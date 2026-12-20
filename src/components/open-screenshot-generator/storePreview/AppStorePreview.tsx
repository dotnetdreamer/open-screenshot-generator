"use client";

/**
 * The App Store side of the store listing preview, laid out the way App Store
 * Connect's device preview lays out a listing on iPhone, iPhone Duo and iPad.
 * The numbers, and where they were read, are in
 * src/lib/storePreview/appStoreDevice.ts; the styles are its style sheets,
 * ported in AppStorePreview.module.css.
 *
 * The screenshots, the header, the search art and the icon are the project's
 * own. The ratings, the age rating and the text under the screenshots are
 * placeholders, as they are in App Store Connect's preview. The tab and button
 * icons are lucide's, standing in for Apple's SF Symbols, which may not be
 * copied.
 */

import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronDownIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  JoystickIcon,
  LayersIcon,
  NewspaperIcon,
  RocketIcon,
  SearchIcon,
  ShareIcon,
  SmartphoneIcon,
  StarIcon,
  TabletIcon,
  WatchIcon,
  XIcon,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import type { ArtboardState, Size } from '@/types/artboard';
import { StaticArtboard } from '../StaticArtboard';
import { AppIconArt } from '../appIcon/AppIconArt';
import { headerTopEdge } from '@/lib/creative/topEdge';
import type { CreativePlacement } from '@/lib/creative/specs';
import type { ListingMedia, ListingShot } from '@/lib/storePreview/listingMedia';
import {
  appStoreLayout,
  closerLookShelf,
  deviceFrame,
  heroView,
  lockupIconSize,
  MEDIA_PLATFORMS,
  mediaShelf,
  placementView,
  productChrome,
  productInset,
  searchCardWidth,
  searchChrome,
  searchGrid,
  searchInset,
  searchMediaSizes,
  searchPlaceholders,
  searchSlots,
  SEARCH_ART_ASPECT,
  SEARCH_GAP,
  shelfItems,
  shelfPlatform,
  type AppStoreLayout,
  type AppStoreView,
  type MediaPlatform,
  type PlaceholderShape,
} from '@/lib/storePreview/appStoreDevice';
import styles from './AppStorePreview.module.css';

export type AppStorePage = 'product' | 'search';

/** What App Store Connect would show from the app's own metadata. */
export interface AppStoreListingText {
  name: string;
  subtitle: string;
  developer: string;
}

/** Where a screenshot goes, for the caller to draw it into. */
export interface ShotBox {
  width: number;
  height: number;
  /** A CSS border-radius. */
  radius: string;
  /** The screenshot lies on its side and is drawn a quarter turn anticlockwise to fill the box. */
  turned: boolean;
}

export interface AppStorePreviewProps {
  view: AppStoreView;
  page: AppStorePage;
  theme: 'light' | 'dark';
  listing: AppStoreListingText;
  /** The project's app icon, or null for App Store Connect's empty icon. */
  icon: ArtboardState | null;
  header?: ArtboardState;
  search?: ArtboardState;
  /** Each platform's screenshots and app previews, in the order its product page shows them. */
  media: ListingMedia;
  /** What a search result shows of each platform's media when there is no search art. */
  searchMedia: ListingMedia;
  /** The app previews the product page shows under "A Closer Look", below the description. */
  closerLook?: ListingShot[];
  renderShot: (shot: ListingShot, box: ShotBox) => React.ReactNode;
  /** The screen. Screenshots scroll in and out of view inside it. */
  screenRef?: React.Ref<HTMLDivElement>;
  /** How much smaller than its own points the dialog draws the phone. */
  zoom?: number;
}

const px = (value: number) => `${value}px`;
const NO_SHOTS: ListingShot[] = [];
const corners = (radii: readonly number[]) => radii.map(px).join(' ');
const PLATFORM_NAMES: Record<MediaPlatform, string> = { iphone: 'iPhone', ipad: 'iPad', watch: 'Apple Watch' };
const PLATFORM_ICONS: Record<MediaPlatform, typeof SmartphoneIcon> = { iphone: SmartphoneIcon, ipad: TabletIcon, watch: WatchIcon };

/**
 * The tabs, with how wide App Store Connect's SF Symbol for each one is, in
 * ems of its font size. Its tabs size themselves to the symbol or the label,
 * whichever is wider, so the stand-in icons take the same room.
 */
const TABS = [
  { id: 'today', label: 'Today', Icon: NewspaperIcon, glyph: 1.085 },
  { id: 'games', label: 'Games', Icon: RocketIcon, glyph: 1.28 },
  { id: 'apps', label: 'Apps', Icon: LayersIcon, glyph: 1.25 },
  { id: 'arcade', label: 'Arcade', Icon: JoystickIcon, glyph: 1.44 },
  { id: 'search', label: 'Search', Icon: SearchIcon, glyph: 1.19 },
] as const;

/** An icon in the room App Store Connect's symbol takes at the same font size: `width` ems wide, one line tall. */
function Glyph({ width, children }: { width: number; children: React.ReactNode }) {
  return (
    <span className={styles.glyph} style={{ width: `${width}em` }}>
      {children}
    </span>
  );
}

/**
 * The developer badge: a square frame around a solid head and shoulders, as
 * App Store Connect draws it. Lucide's version has an outlined person.
 */
function DeveloperIcon({ size }: { size: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden>
      <rect x="3" y="3" width="18" height="18" rx="2.8" fill="none" stroke="currentColor" strokeWidth="1.8" />
      <circle cx="12" cy="9.9" r="3.8" />
      <path d="M4.9 20.5a7.1 4.7 0 0 1 14.2 0z" />
    </svg>
  );
}

/** For the box an app preview's poster is drawn in: keeps the captions over the footage in WebKit. */
export const POSTER_CLASS = styles.poster;

/**
 * The play button App Store Connect puts in the middle of an app preview: a
 * 48 point frosted circle over the whole preview. It fades out while the
 * preview plays, and can't be pressed then, as there is no pause.
 */
export function AppStorePlayButton({ playing = false, onPlay }: { playing?: boolean; onPlay?: () => void }) {
  return (
    <button
      type="button"
      className={cn(styles.playSurface, playing && styles.playInert)}
      aria-label="Play"
      tabIndex={playing ? -1 : undefined}
      onClick={onPlay}
      data-play-button
      data-playing={playing ? '' : undefined}
    >
      <span className={cn(styles.playCircle, playing && styles.playing)} aria-hidden>
        <svg width="16" height="18" viewBox="0 0 16 18" fill="currentColor">
          <path d="M2.6 1.9c0-1 1.1-1.6 1.9-1.1l10.4 6.6c.8.5.8 1.7 0 2.2L4.5 16.2c-.8.5-1.9-.1-1.9-1.1z" />
        </svg>
      </span>
    </button>
  );
}

type TabId = (typeof TABS)[number]['id'];

/**
 * Whether the browser tracks the screen's font by its size, as Chrome and
 * Safari do with the system font on Apple devices: 17 point text set tighter
 * than 12 point text scaled up. The screen's styles then give that tracking
 * back (see --trak-* in the styles), because App Store Connect's own font has
 * none. Measured as a ratio, so the phone's zoom in the dialog does not count.
 */
function useSizeTracking(screen: React.RefObject<HTMLDivElement>): boolean {
  const [tracked, setTracked] = useState(false);
  useLayoutEffect(() => {
    const host = screen.current;
    if (!host) return;
    const probe = document.createElement('span');
    probe.textContent = 'Sphinx of black quartz, judge my vow';
    probe.style.cssText =
      'position:absolute;top:0;left:0;visibility:hidden;white-space:nowrap;font-weight:400;letter-spacing:0;font-variation-settings:"opsz" 17';
    host.appendChild(probe);
    probe.style.fontSize = '12px';
    const small = probe.getBoundingClientRect().width;
    probe.style.fontSize = '17px';
    const large = probe.getBoundingClientRect().width;
    probe.remove();
    // Tracked, the 17 point line is about 5% short of 17/12 of the 12 point one.
    setTracked(small > 0 && large / small < (17 / 12) * 0.97);
  }, [screen]);
  return tracked;
}

// --- small parts ------------------------------------------------------------------

function Circle({ small = false, children }: { small?: boolean; children: React.ReactNode }) {
  return <div className={cn(styles.glass, styles.button, styles.circle, small && styles.circleSmall)}>{children}</div>;
}

const BackButton = () => (
  <Circle>
    <ChevronLeftIcon width={24} height={24} strokeWidth={2.2} aria-hidden />
  </Circle>
);

const ShareButton = () => (
  <Circle>
    <ShareIcon width={20} height={20} strokeWidth={2} aria-hidden />
  </Circle>
);

function GetPill({ className }: { className?: string }) {
  return <div className={cn(styles.glass, styles.button, styles.pill, styles.blueGlass, className)}>Get</div>;
}

/**
 * Five filled stars. App Store Connect fills its empty ones too, in a see-through
 * grey, so the edge where the outline lies over the fill reads darker.
 */
function Stars({ size, color }: { size: number; color: string }) {
  return (
    <span className={styles.stars} style={{ color }} aria-hidden>
      {Array.from({ length: 5 }, (_, i) => (
        <StarIcon key={i} width={size} height={size} strokeWidth={1.6} fill="currentColor" />
      ))}
    </span>
  );
}

function TabBar({ active }: { active: TabId }) {
  return (
    <div className={cn(styles.glass, styles.tabBar)} aria-hidden>
      {TABS.map(({ id, label, Icon, glyph }) => (
        <div key={id} className={cn(styles.tab, id === active && styles.tabActive)}>
          <Glyph width={glyph}>
            <Icon width="1em" height="1em" strokeWidth={2} />
          </Glyph>
          <span className={styles.tabLabel}>{label}</span>
        </div>
      ))}
    </div>
  );
}

/** iPad's tabs, at the top between the back and share buttons. Search is its icon alone. */
function TopTabBar() {
  return (
    <div className={cn(styles.glass, styles.topTabBar)} aria-hidden>
      {TABS.map(({ id, label }) =>
        id === 'search' ? (
          <div key={id} className={styles.topTab}>
            <Glyph width={1.19}>
              <SearchIcon width="1em" height="1em" strokeWidth={2.4} />
            </Glyph>
          </div>
        ) : (
          <div key={id} className={cn(styles.topTab, id === 'apps' && styles.tabActive)}>
            {label}
          </div>
        )
      )}
    </div>
  );
}

/** iPhone Duo's upright tabs, icons only. The outer screen on its side keeps just the open tab. */
function SideTabs({ active, onlyActive = false }: { active: TabId; onlyActive?: boolean }) {
  return (
    <div className={cn(styles.glass, styles.sideTabs)} aria-hidden>
      {TABS.filter((tab) => !onlyActive || tab.id === active).map(({ id, Icon, glyph }) => (
        <div key={id} className={cn(styles.sideTab, id === active && styles.tabActive)}>
          <Glyph width={glyph}>
            <Icon width="1em" height="1em" strokeWidth={2} />
          </Glyph>
        </div>
      ))}
    </div>
  );
}

/** The grid App Store Connect draws where an app has no icon yet. */
function IconPlaceholder() {
  return (
    <svg className={styles.iconPlaceholder} viewBox="0 0 100 100" fill="none" stroke="currentColor" strokeWidth={0.7} aria-hidden>
      <rect x="0.5" y="0.5" width="99" height="99" rx="29.5" />
      <rect x="14" y="14" width="72" height="72" rx="16" />
      <circle cx="50" cy="50" r="38" />
      <circle cx="50" cy="50" r="21" />
      <circle cx="50" cy="50" r="12" />
      <path d="M0 0l100 100M100 0L0 100M50 0v100M0 50h100M29 0v100M71 0v100M0 29h100M0 71h100" />
    </svg>
  );
}

function AppIcon({
  board,
  size,
  radius,
  bordered = false,
  label,
  className,
}: {
  board: ArtboardState | null;
  size: number;
  radius: string;
  bordered?: boolean;
  label?: string;
  className?: string;
}) {
  return (
    <div className={cn(styles.icon, bordered && styles.iconBordered, className)} style={{ width: size, height: size, borderRadius: radius }}>
      {board ? <AppIconArt board={board} size={size} shape="square" label={label} /> : <IconPlaceholder />}
    </div>
  );
}

/**
 * Header or search art, filling its box the way an image with object-fit:
 * cover does. A universal image is cut for the placement first, as App Store
 * Connect cuts it.
 */
function CreativeArt({
  board,
  placement,
  width,
  height,
  radius = 0,
}: {
  board: ArtboardState;
  placement: CreativePlacement;
  width: number;
  height: number;
  radius?: number;
}) {
  const crop = placementView(board, placement, { width, height });
  const scale = width / crop.width;
  return (
    <div data-creative-crop={placement} style={{ position: 'relative', width, height, overflow: 'hidden', borderRadius: radius, flex: 'none' }}>
      <div style={{ position: 'absolute', left: -crop.x * scale, top: -crop.y * scale }}>
        <StaticArtboard artboard={board} scale={scale} />
      </div>
    </div>
  );
}

// --- the product page ---------------------------------------------------------------

/**
 * The header. On iPhone and iPad it starts under a strip of its own top edge,
 * mirrored and blurred, which is how App Store Connect fills the space behind
 * the status bar and the buttons. iPhone Duo starts it at the top of the screen.
 *
 * App Store Connect has the browser mirror it, with -webkit-box-reflect. Here
 * the top of the art is drawn a second time, flipped, because WebKit, which
 * the Mac app runs in, leaves the reflection out when the box it belongs to
 * clips. The strip lies a few pixels over the header and fades out there. The
 * dialog scales the phone down, so where the two meet is hardly ever a whole
 * pixel, and side by side they let a pale line through.
 */
function Hero({
  layout,
  header,
  insetTop,
  pixel,
}: {
  layout: AppStoreLayout;
  header: ArtboardState;
  insetTop: number;
  pixel: number;
}) {
  const { box, crop } = heroView(layout, header);
  const scale = box.width / crop.width;
  const edge = useMemo(
    () => (box.mirror > 0 ? headerTopEdge(header, crop, box.mirror / scale).board : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [header, crop.x, crop.y, crop.width, crop.height, box.mirror, scale]
  );
  // Counted from the strip's end over the header, in pixels (as AppStorePreview
  // rounds them): two with nothing in them, one for the soft edge of the art,
  // one to fade in over, and one that covers the soft edge of the header. The
  // empty ones are for WebKit, which leaves a little of whatever is in the row
  // where a mask's own box ends.
  const [empty, clear, solid, seam] = [2, 3, 4, 5].map((count) => count * pixel);
  const strip = box.mirror + seam;
  // Stretched from where it starts, the art still ends where Apple's does, and
  // nothing from further down the art shows along the top of the screen.
  const stretch = (strip - empty) / box.mirror;
  return (
    <div className={styles.hero} style={{ marginTop: -insetTop, paddingTop: box.mirror }}>
      <div className={styles.heroFrame} style={{ height: box.height }}>
        <CreativeArt board={header} placement="header" width={box.width} height={box.height} />
      </div>
      {edge && (
        <>
          <div
            className={styles.heroFlip}
            style={{ height: strip, '--clear': px(clear), '--solid': px(solid) } as React.CSSProperties}
            aria-hidden
          >
            <div className={styles.heroFlipArt} style={{ top: empty }}>
              <div
                style={{
                  position: 'absolute',
                  left: -crop.x * scale,
                  top: -crop.y * scale,
                  transform: `scaleY(${stretch})`,
                  transformOrigin: `0 ${px(crop.y * scale)}`,
                }}
              >
                <StaticArtboard artboard={edge} scale={scale} />
              </div>
            </div>
          </div>
          <div className={styles.heroMaterial} />
        </>
      )}
    </div>
  );
}

/** The developer's name first, then the subtitle three seconds later in the same place. */
function CrossFade({ first, then }: { first: string; then: string }) {
  const [waited, setWaited] = useState(false);
  useEffect(() => {
    const timer = window.setTimeout(() => setWaited(true), 3000);
    return () => window.clearTimeout(timer);
  }, []);
  const second = waited && then.trim().length > 0;
  return (
    <div className={styles.crossFade}>
      <span style={{ opacity: second ? 0 : 1 }}>{first}</span>
      <span style={{ opacity: second ? 1 : 0 }}>{then}</span>
    </div>
  );
}

function Lockup({
  layout,
  listing,
  icon,
  sentinelRef,
}: {
  layout: AppStoreLayout;
  listing: AppStoreListingText;
  icon: ArtboardState | null;
  sentinelRef: React.RefObject<HTMLDivElement>;
}) {
  return (
    <div className={cn(styles.section, styles.lockupWrapper)}>
      <div className={styles.lockup}>
        <div ref={sentinelRef} className={styles.sentinel} aria-hidden />
        <AppIcon className={styles.lockupIcon} board={icon} size={lockupIconSize(layout)} radius="30%" bordered label="App icon" />
        <div className={styles.appDetails}>
          <div className={styles.upperDetails}>
            <div className={styles.lockupTitle}>{listing.name}</div>
            <div className={styles.lockupSubtitle}>
              <CrossFade first={listing.developer} then={listing.subtitle} />
            </div>
          </div>
          <div className={styles.cta}>
            <span className={styles.getButton}>Get</span>
          </div>
        </div>
      </div>
    </div>
  );
}

function Kpi({ badge, value, sub }: { badge: string; value: React.ReactNode; sub: React.ReactNode }) {
  return (
    <div className={styles.kpiItem}>
      <div className={styles.kpi}>
        <div className={styles.kpiBadge}>{badge}</div>
        <div className={styles.kpiValue}>{value}</div>
        <div className={styles.kpiSub}>{sub}</div>
      </div>
    </div>
  );
}

/** The row under the lockup. App Store Connect fills it with placeholders too. */
function KpiRow({ developer }: { developer: string }) {
  return (
    <div className={cn(styles.section, styles.kpiWrapper)}>
      <div className={styles.kpiRow}>
        <Kpi badge="- Ratings" value={<span className={styles.dash} />} sub={<Stars size={13} color="var(--color-tertiary)" />} />
        <Kpi badge="Age Rating" value={<span className={styles.dash} />} sub="Years" />
        <Kpi badge="Developer" value={<DeveloperIcon size={24} />} sub={developer} />
      </div>
    </div>
  );
}

function Platforms({ list }: { list: MediaPlatform[] }) {
  return (
    <span className={styles.platforms}>
      <span className={styles.platformIcons} aria-hidden>
        {list.map((platform) => {
          const Icon = PLATFORM_ICONS[platform];
          return <Icon key={platform} width={16} height={16} strokeWidth={1.8} />;
        })}
      </span>
      <span className={styles.platformNames}>{list.map((platform) => PLATFORM_NAMES[platform]).join(', ')}</span>
    </span>
  );
}

/** How placeholders take the place of screenshots: compact rows share the card, wide ones fill a 16:9 box. */
function placeholderSizes(layout: AppStoreLayout, shape: PlaceholderShape, card: number): Size[] {
  if (layout.regular) {
    const height = (card * 9) / (layout.view.device === 'ipad' ? 14 : 16);
    return Array.from({ length: shape.count }, () => ({ width: height * shape.aspect, height }));
  }
  const width = (card - (shape.count - 1) * SEARCH_GAP) / shape.count;
  return Array.from({ length: shape.count }, () => ({ width, height: width / shape.aspect }));
}

function Shelf({
  layout,
  platform,
  entries,
  renderShot,
}: {
  layout: AppStoreLayout;
  platform: MediaPlatform;
  entries: ListingShot[];
  renderShot: AppStorePreviewProps['renderShot'];
}) {
  if (entries.length === 0) {
    // No screenshots for this platform yet: grey slots in the shape App Store Connect uses.
    const duo = platform === 'iphone' && layout.view.device === 'duo';
    const shape = searchPlaceholders(platform === 'ipad' ? 'ipad' : duo ? 'duo' : 'iphone');
    const sizes = Array.from({ length: 3 }, () => ({ width: 9, height: 9 / shape.aspect }));
    const shelf = mediaShelf(layout, platform, sizes);
    const radius = duo ? corners(shape.radii) : px(shelf.radius);
    return (
      <div className={styles.carousel} style={{ columnGap: shelf.gutter }} aria-hidden>
        {sizes.map((_, i) => (
          <div
            key={i}
            className={cn(styles.mediaItem, styles.placeholder)}
            style={{ width: shelf.widths[i], height: shelf.heights[i], borderRadius: radius }}
          />
        ))}
      </div>
    );
  }
  const items = shelfItems(entries.map((entry) => entry.size));
  const shelf = mediaShelf(
    layout,
    platform,
    items.map((item) => item.size)
  );
  return (
    <div className={styles.carousel} style={{ columnGap: shelf.gutter }}>
      {entries.map((entry, i) => {
        const box: ShotBox = { width: shelf.widths[i], height: shelf.heights[i], radius: px(shelf.radius), turned: items[i].turned };
        return (
          <div key={entry.index} className={styles.mediaItem} style={{ width: box.width, height: box.height, borderRadius: box.radius }}>
            {renderShot(entry, box)}
          </div>
        );
      })}
    </div>
  );
}

/**
 * The screenshots for this device, and the row of platform names under them.
 * Screenshots for the other platforms wait behind that row, as they do in the
 * store, and open when it is clicked.
 */
function MediaSection({
  layout,
  media,
  renderShot,
}: {
  layout: AppStoreLayout;
  media: ListingMedia;
  renderShot: AppStorePreviewProps['renderShot'];
}) {
  const [expanded, setExpanded] = useState(false);
  // App Store Connect lists the platforms that have media, this device's own
  // first, so a Watch-only listing leads with the Watch (Oa in its script).
  const own = shelfPlatform(layout.view.device, { ipad: media.ipad.length > 0 });
  const withMedia = [own, ...MEDIA_PLATFORMS.filter((platform) => platform !== own)].filter(
    (platform) => media[platform].length > 0
  );
  const first: MediaPlatform = withMedia[0] ?? (layout.view.device === 'ipad' ? 'ipad' : 'iphone');
  const others = withMedia.filter((platform) => platform !== first);
  const listed = [first, ...others];
  return (
    <>
      <div className={styles.media}>
        <Shelf layout={layout} platform={first} entries={media[first]} renderShot={renderShot} />
      </div>
      <div className={styles.section}>
        {others.length > 0 && !expanded ? (
          <button type="button" className={styles.platformRow} style={{ width: '100%', textAlign: 'left' }} onClick={() => setExpanded(true)}>
            <Platforms list={listed} />
            <ChevronDownIcon width={18} height={18} strokeWidth={2} aria-hidden />
          </button>
        ) : (
          <div className={styles.platformRow}>
            <Platforms list={expanded ? [first] : listed} />
          </div>
        )}
      </div>
      {expanded &&
        others.map((platform) => (
          <React.Fragment key={platform}>
            <div className={styles.media}>
              <Shelf layout={layout} platform={platform} entries={media[platform]} renderShot={renderShot} />
            </div>
            <div className={styles.section}>
              <div className={styles.platformRow}>
                <Platforms list={[platform]} />
              </div>
            </div>
          </React.Fragment>
        ))}
    </>
  );
}

function Bars({ widths }: { widths: string[] }) {
  return (
    <div className={styles.lines} aria-hidden>
      {widths.map((width, i) => (
        <div key={i} className={styles.bar} style={{ width }} />
      ))}
    </div>
  );
}

function Block({ title, chevron = true, children }: { title: string; chevron?: boolean; children: React.ReactNode }) {
  return (
    <div className={cn(styles.section, styles.block)}>
      <div className={styles.blockTitle}>
        {title}
        {chevron && <ChevronRightIcon className={styles.muted} width={20} height={20} strokeWidth={2.6} aria-hidden />}
      </div>
      {children}
    </div>
  );
}

/**
 * The app previews too unlike the screenshots in shape to share their row,
 * each a column wide in the columns of a row of screenshots on their side,
 * under App Store Connect's "A Closer Look" title (A_CLOSER_LOOK).
 */
function CloserLook({
  layout,
  shots,
  renderShot,
}: {
  layout: AppStoreLayout;
  shots: ListingShot[];
  renderShot: AppStorePreviewProps['renderShot'];
}) {
  const shelf = closerLookShelf(
    layout,
    shots.map((shot) => shot.size)
  );
  return (
    <div className={styles.closerLook} data-closer-look>
      <div className={styles.section}>
        <div className={cn(styles.blockTitle, styles.shelfTitle)}>A Closer Look</div>
      </div>
      <div className={styles.carousel} style={{ columnGap: shelf.gutter }}>
        {shots.map((shot, i) => {
          const box: ShotBox = { width: shelf.widths[i], height: shelf.heights[i], radius: px(shelf.radius), turned: false };
          return (
            <div key={shot.index} className={styles.mediaItem} style={{ width: box.width, height: box.height, borderRadius: box.radius }}>
              {renderShot(shot, box)}
            </div>
          );
        })}
      </div>
    </div>
  );
}

function BelowTheShots({
  layout,
  developer,
  closerLook,
  renderShot,
}: {
  layout: AppStoreLayout;
  developer: string;
  closerLook: ListingShot[];
  renderShot: AppStorePreviewProps['renderShot'];
}) {
  return (
    <>
      <div className={cn(styles.section, styles.details)}>
        <div className={styles.detailsInner}>
          <div className={styles.descriptionRow}>
            <div className={styles.description} aria-hidden>
              <div className={styles.bar} style={{ width: '100%' }} />
              <div className={styles.bar} style={{ width: '94%' }} />
              <div className={styles.bar} style={{ width: '58%' }} />
            </div>
            <div className={styles.developer}>
              <div>
                <div className={styles.developerName}>{developer}</div>
                <div className={styles.developerTitle}>Developer</div>
              </div>
              {!layout.regular && <ChevronRightIcon className={styles.muted} width={18} height={18} strokeWidth={2.2} aria-hidden />}
            </div>
          </div>
        </div>
      </div>
      {closerLook.length > 0 && <CloserLook layout={layout} shots={closerLook} renderShot={renderShot} />}
      <Block title="Ratings & Reviews">
        <div className={styles.ratingsRow}>
          <span className={styles.bigDash} />
          <span className={styles.ratingsCount}>
            <Stars size={13} color="var(--color-tertiary)" />- Ratings
          </span>
        </div>
      </Block>
      <Block title="What's New">
        <Bars widths={['100%', '72%']} />
      </Block>
      <Block title="App Privacy">
        <Bars widths={['100%', '96%', '40%']} />
      </Block>
      <Block title="Information" chevron={false}>
        <div style={{ marginTop: 10 }}>
          <div className={styles.infoRow}>
            <span className={styles.muted}>Seller</span>
            <span>{developer}</span>
          </div>
          <div className={styles.infoRow}>
            <span className={styles.muted}>Age Rating</span>
            <span className={styles.bar} style={{ width: 90 }} />
          </div>
          <div className={styles.infoRow}>
            <span className={styles.muted}>Copyright</span>
            <span className={styles.bar} style={{ width: 90 }} />
          </div>
          <div className={styles.infoRow}>
            <span style={{ color: 'var(--color-sysblue)' }}>Privacy Policy</span>
          </div>
        </div>
      </Block>
    </>
  );
}

/** iPhone Duo's upright bar: how far down it starts and how far up it stops. */
function sideBarPadding(layout: AppStoreLayout, page: AppStorePage): React.CSSProperties {
  if (layout.view.orientation === 'portrait') return { paddingTop: 22 };
  if (layout.view.screen === 'outer') return { paddingBottom: page === 'product' ? 74 : 80 };
  return {};
}

function ProductPage({
  layout,
  listing,
  icon,
  header,
  media,
  closerLook,
  renderShot,
  pixel,
}: {
  layout: AppStoreLayout;
  listing: AppStoreListingText;
  icon: ArtboardState | null;
  header?: ArtboardState;
  media: ListingMedia;
  closerLook: ListingShot[];
  renderShot: AppStorePreviewProps['renderShot'];
  pixel: number;
}) {
  const chrome = productChrome(layout);
  const contentRef = useRef<HTMLDivElement>(null);
  const sentinelRef = useRef<HTMLDivElement>(null);
  const [scrolled, setScrolled] = useState(false);
  // On once the top of the lockup goes under the top edge, as App Store Connect's observer has it.
  const onScroll = useCallback(() => {
    const content = contentRef.current;
    const sentinel = sentinelRef.current;
    if (content && sentinel) setScrolled(content.scrollTop > sentinel.offsetTop);
  }, []);
  const duo = layout.view.device === 'duo';
  const vars = {
    '--chrome-top': px(layout.chromeTop),
    '--scroll-backdrop-height': px(chrome.scrollBackdrop),
    '--inset-end': px(productInset(layout)),
  } as React.CSSProperties;

  return (
    <div className={cn(styles.chrome, scrolled && styles.scrolled)} style={vars}>
      <div className={cn(styles.tint, scrolled && (duo || layout.compact) && styles.on)} />
      <div className={cn(styles.backdrop, !duo && layout.width >= 727 && styles.backdropFaded, scrolled && styles.on)} />
      <div ref={contentRef} className={styles.content} style={{ paddingTop: chrome.contentInsetTop, paddingBottom: 60 }} onScroll={onScroll}>
        {header && <Hero layout={layout} header={header} insetTop={chrome.contentInsetTop} pixel={pixel} />}
        <Lockup layout={layout} listing={listing} icon={icon} sentinelRef={sentinelRef} />
        <KpiRow developer={listing.developer} />
        <MediaSection layout={layout} media={media} renderShot={renderShot} />
        <BelowTheShots layout={layout} developer={listing.developer} closerLook={closerLook} renderShot={renderShot} />
      </div>

      {duo ? (
        <>
          <div className={cn(styles.scrolledLockup, scrolled && styles.on)}>
            {icon && <AppIcon className={styles.miniIcon} board={icon} size={40} radius="22%" />}
            <span className={styles.miniTitle}>{listing.name}</span>
            <GetPill className={styles.miniGet} />
          </div>
          {layout.pose === 'inner-portrait' ? (
            <>
              <div className={styles.duoNavRow}>
                <BackButton />
                <div className={styles.navTrailing}>
                  <ShareButton />
                  <div className={styles.statusPill} style={{ width: 106, height: 54 }} />
                </div>
              </div>
              <div className={styles.bottom}>
                <TabBar active="apps" />
              </div>
            </>
          ) : (
            <div className={styles.sideBar} style={sideBarPadding(layout, 'product')}>
              {layout.pose !== 'outer-landscape' && (
                <div className={styles.statusPill} style={{ width: 54, height: layout.view.orientation === 'portrait' ? 135 : 84 }} />
              )}
              <BackButton />
              <ShareButton />
              <SideTabs active="apps" onlyActive={layout.pose === 'outer-landscape'} />
            </div>
          )}
        </>
      ) : layout.compact ? (
        <>
          <div className={styles.navRow}>
            <BackButton />
          </div>
          <div className={cn(styles.navRow, styles.navEnd, scrolled && styles.navHidden)}>
            <ShareButton />
          </div>
          <div className={cn(styles.navRow, styles.navEnd, !scrolled && styles.navHidden)}>
            {icon && <AppIcon className={styles.navIcon} board={icon} size={43} radius="30%" />}
            <GetPill />
          </div>
          <div className={styles.bottom}>
            <TabBar active="apps" />
          </div>
        </>
      ) : (
        <>
          <div className={styles.top}>
            <div className={styles.topRow}>
              <BackButton />
              <TopTabBar />
              <ShareButton />
            </div>
          </div>
          <div className={cn(styles.pillWrapper, scrolled && styles.on)}>
            <div className={cn(styles.glass, styles.scrolledPill)}>
              {icon && <AppIcon className={styles.pillIcon} board={icon} size={28} radius="30%" />}
              <span className={styles.pillTitle}>{listing.name}</span>
              <span className={styles.pillGet}>Get</span>
            </div>
          </div>
        </>
      )}
    </div>
  );
}

// --- the search page ------------------------------------------------------------------

function SearchTop({ layout }: { layout: AppStoreLayout }) {
  const device = layout.view.device;
  const bar = (
    <div className={cn(styles.glass, styles.searchBar)}>
      <span className={styles.searchIcon}>
        <Glyph width={1.19}>
          <SearchIcon width={15} height={15} strokeWidth={2.4} aria-hidden />
        </Glyph>
      </span>
      <span className={styles.searchText}>Search</span>
    </div>
  );
  const close = (
    <Circle small>
      <XIcon width={20} height={20} strokeWidth={2.2} aria-hidden />
    </Circle>
  );
  if (device === 'duo') {
    const inner = layout.view.screen === 'inner';
    const clearance = layout.sideBar ? layout.sideBar.clearance + 16 : 16;
    const row = (
      <div className={styles.searchRow}>
        {bar}
        {close}
      </div>
    );
    return (
      <div
        className={cn(styles.searchTop, styles.searchTopDuo)}
        style={{ paddingLeft: inner ? 24 : 21, paddingRight: clearance + (inner && layout.view.orientation === 'landscape' ? 16 : 6) }}
      >
        {layout.pose === 'inner-portrait' ? (
          <div className={styles.searchAxisRow}>
            <div style={{ flex: 1, minWidth: 0 }}>{row}</div>
            <div className={cn(styles.statusPill, styles.statusPillGrey)} style={{ width: 106, height: 54 }} />
          </div>
        ) : (
          row
        )}
      </div>
    );
  }
  const ipad = device === 'ipad';
  return (
    <div className={styles.searchTop} style={ipad ? { paddingLeft: 24, paddingRight: 24 } : undefined}>
      <div className={styles.searchBlur} />
      <div className={styles.searchRow}>
        {ipad && (
          // App Store Connect sizes this pill as if its chevron were 10 points wide, then
          // centres the whole 16.7 point symbol, so both ends lie 3.3 points into the padding.
          <div className={cn(styles.glass, styles.button, styles.pill)}>
            <span style={{ marginLeft: -3.3 }}>Filters</span>
            <svg width={16.7} height={10.6} viewBox="0 0 16.7 10.6" style={{ marginRight: -3.3, flex: 'none' }} aria-hidden>
              <path
                d="M1.85 1.6 8.35 9l6.5-7.4"
                fill="none"
                stroke="currentColor"
                strokeWidth={1.7}
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </div>
        )}
        {bar}
        {!ipad && close}
      </div>
    </div>
  );
}

function SkeletonCard({ layout }: { layout: AppStoreLayout }) {
  const shape = searchPlaceholders(layout.view.device);
  const sizes = placeholderSizes(layout, shape, searchCardWidth(layout));
  return (
    <div className={styles.skeleton} aria-hidden>
      <div className={styles.skeletonHeader}>
        <div className={styles.skeletonIcon} />
        <div className={styles.skeletonMeta}>
          <div className={styles.skeletonTitle} />
          <div className={styles.skeletonSubtitle} />
          <div className={styles.skeletonRating}>
            <Stars size={11} color="var(--color-placeholder)" />
          </div>
          <div className={styles.skeletonButton} />
        </div>
      </div>
      {layout.view.device !== 'ipad' && (
        <div className={styles.skeletonRibbon}>
          <span className={styles.skeletonFirst}>
            <span className={styles.skeletonBar} />
          </span>
          <span className={styles.skeletonBar} />
        </div>
      )}
      <div className={cn(styles.shots, styles.shotsCentered)}>
        {sizes.map((size, i) => (
          <div key={i} className={styles.placeholder} style={{ width: size.width, height: size.height, borderRadius: corners(shape.radii) }} />
        ))}
      </div>
    </div>
  );
}

/** Your app's search result: the search art when there is some, else its first screenshots. */
function SearchCard({
  layout,
  listing,
  icon,
  search,
  media,
  renderShot,
}: {
  layout: AppStoreLayout;
  listing: AppStoreListingText;
  icon: ArtboardState | null;
  search?: ArtboardState;
  /** searchMedia: what leads the result for each platform. */
  media: ListingMedia;
  renderShot: AppStorePreviewProps['renderShot'];
}) {
  const ipad = layout.view.device === 'ipad';
  let pictures: React.ReactNode;
  if (search) {
    const [size] = searchMediaSizes(layout, [{ width: SEARCH_ART_ASPECT, height: 1 }], 1, { art: true });
    pictures = <CreativeArt board={search} placement="search" width={size.width} height={size.height} radius={12} />;
  } else {
    const platform = shelfPlatform(layout.view.device, { ipad: media.ipad.length > 0 });
    const entries = media[platform];
    if (entries.length === 0) {
      const shape = searchPlaceholders(layout.view.device);
      pictures = placeholderSizes(layout, shape, searchCardWidth(layout)).map((size, i) => (
        <div key={i} className={styles.placeholder} style={{ width: size.width, height: size.height, borderRadius: corners(shape.radii) }} />
      ));
    } else {
      const slots = searchSlots(layout.view.device, entries.map((entry) => entry.size));
      const shown = entries.slice(0, slots);
      const items = shelfItems(shown.map((entry) => entry.size));
      const sizes = searchMediaSizes(
        layout,
        items.map((item) => item.size),
        slots
      );
      const radius = px(platform === 'ipad' ? 5 : 12);
      pictures = shown.map((entry, i) => {
        const box: ShotBox = { width: sizes[i].width, height: sizes[i].height, radius, turned: items[i].turned };
        return (
          <div key={entry.index} className={styles.searchShot} style={{ width: box.width, height: box.height, borderRadius: radius }}>
            {renderShot(entry, box)}
          </div>
        );
      });
    }
  }
  return (
    <div className={styles.card}>
      <div className={styles.cardHeader}>
        <AppIcon className={styles.cardIcon} board={icon} size={60} radius="22%" label="App icon" />
        <div className={styles.cardMeta}>
          <div className={styles.cardDetails}>
            <div className={styles.cardName}>{listing.name}</div>
            {listing.subtitle.trim() && <div className={styles.cardSubtitle}>{listing.subtitle}</div>}
            <div className={styles.cardRating}>
              <Stars size={11} color="var(--color-secondary)" />
            </div>
          </div>
          <div className={styles.cardButtonWrap}>
            <div className={styles.cardGet}>Get</div>
          </div>
        </div>
      </div>
      {!ipad && (
        <div className={styles.ribbon}>
          <span className={styles.ribbonDeveloper}>
            <DeveloperIcon size={10} />
            <span className={styles.ribbonName}>{listing.developer}</span>
          </span>
        </div>
      )}
      <div className={cn(styles.shots, styles.shotsCentered)}>{pictures}</div>
    </div>
  );
}

function SearchPage({
  layout,
  listing,
  icon,
  search,
  media,
  renderShot,
}: {
  layout: AppStoreLayout;
  listing: AppStoreListingText;
  icon: ArtboardState | null;
  search?: ArtboardState;
  media: ListingMedia;
  renderShot: AppStorePreviewProps['renderShot'];
}) {
  const grid = searchGrid(layout);
  const chrome = searchChrome(layout);
  const device = layout.view.device;
  const vars = {
    '--chrome-top': px(layout.searchChromeTop),
    '--inset-end': px(searchInset(layout)),
  } as React.CSSProperties;
  const gridVars = {
    '--grid-columns': String(grid.columns),
    '--grid-gutter': px(grid.gutter),
    '--grid-row-gap': px(grid.rowGap),
    '--grid-margin': px(grid.margin),
    ...(grid.centered ? { '--grid-max-col-width': px(grid.centered) } : null),
  } as React.CSSProperties;

  return (
    <div className={styles.chrome} style={vars}>
      <div className={styles.content} style={{ paddingTop: chrome.contentTop, paddingBottom: chrome.contentBottom }}>
        <div className={cn(styles.grid, grid.centered && styles.gridCentered)} style={gridVars}>
          <SearchCard layout={layout} listing={listing} icon={icon} search={search} media={media} renderShot={renderShot} />
          {[0, 1, 2].map((i) => (
            <SkeletonCard key={i} layout={layout} />
          ))}
        </div>
      </div>
      <SearchTop layout={layout} />
      {device === 'duo' && layout.pose !== 'inner-portrait' ? (
        <div className={styles.sideBar} style={sideBarPadding(layout, 'search')}>
          {layout.pose !== 'outer-landscape' && (
            <div
              className={cn(styles.statusPill, styles.statusPillGrey)}
              style={{ width: 54, height: layout.view.orientation === 'portrait' ? 135 : 84, marginBottom: 4 }}
            />
          )}
          <SideTabs active="search" />
        </div>
      ) : device === 'ipad' ? null : (
        <div className={cn(styles.bottom, styles.bottomBlock)} style={device === 'duo' ? { padding: '8px 16px 20px' } : undefined}>
          <TabBar active="search" />
        </div>
      )}
    </div>
  );
}

// --- the device -----------------------------------------------------------------------

export function AppStorePreview({
  view,
  page,
  theme,
  listing,
  icon,
  header,
  search,
  media,
  searchMedia,
  closerLook = NO_SHOTS,
  renderShot,
  screenRef,
  zoom = 1,
}: AppStorePreviewProps) {
  const layout = useMemo(() => appStoreLayout(view), [view]);
  const frame = deviceFrame(layout);
  // A pixel of the display in points, rounded up to whole pixels of the phone
  // before the dialog scales it down. WebKit moves the edges of boxes onto
  // those, so an edge put a whole number of them in stays where it was put.
  const pixel = Math.ceil(1 / zoom - 1e-6) / (typeof window === 'undefined' ? 1 : window.devicePixelRatio || 1);
  const ownScreen = useRef<HTMLDivElement>(null);
  const tracked = useSizeTracking(ownScreen);
  const setScreen = useCallback(
    (node: HTMLDivElement | null) => {
      (ownScreen as React.MutableRefObject<HTMLDivElement | null>).current = node;
      if (typeof screenRef === 'function') screenRef(node);
      else if (screenRef) (screenRef as React.MutableRefObject<HTMLDivElement | null>).current = node;
    },
    [screenRef]
  );
  // A new device starts at the top with its own scroll and timers, as App Store Connect does.
  const key = `${layout.view.device}-${layout.view.screen}-${layout.view.orientation}`;

  const screen = (
    <div
      ref={setScreen}
      className={styles.screen}
      data-theme={theme}
      data-tracking={tracked ? 'size' : undefined}
      data-size-class={layout.regular ? 'regular' : 'compact'}
      data-device={layout.view.device}
      data-screen={layout.view.device === 'duo' ? layout.view.screen : undefined}
      data-orientation={layout.view.orientation}
      style={
        {
          width: layout.width,
          height: layout.height,
          borderRadius: corners(frame.screenRadii),
          clipPath: `inset(0 round ${corners(frame.screenRadii)})`,
          '--side-padding': px(layout.margin),
        } as React.CSSProperties
      }
    >
      {page === 'product' ? (
        <ProductPage
          key={key}
          layout={layout}
          listing={listing}
          icon={icon}
          header={header}
          media={media}
          closerLook={closerLook}
          renderShot={renderShot}
          pixel={pixel}
        />
      ) : (
        <SearchPage key={key} layout={layout} listing={listing} icon={icon} search={search} media={searchMedia} renderShot={renderShot} />
      )}
    </div>
  );

  const device = (
    <div className={styles.frame} style={{ padding: frame.bezel, borderRadius: corners(frame.frameRadii) }}>
      {screen}
      <div
        className={styles.aperture}
        style={{ inset: frame.bezel + pixel, borderRadius: corners(frame.screenRadii.map((radius) => Math.max(0, radius - pixel))) }}
      />
      {frame.camera && (
        <div
          className={styles.camera}
          style={{
            left: frame.camera.x,
            top: frame.camera.y,
            width: frame.camera.width,
            height: frame.camera.height,
            borderRadius: frame.camera.shape === 'pill' ? frame.camera.height / 2 : '50%',
          }}
        />
      )}
    </div>
  );

  // Always the same two wrappers, so switching devices keeps the screen element the caller watches.
  const rim = frame.rim;
  return (
    <div
      className={rim ? styles.rim : undefined}
      style={
        rim
          ? { borderRadius: corners(frame.frameRadii.map((radius, i) => (rim.square[i] ? 0 : radius + rim.width))) }
          : undefined
      }
    >
      {device}
    </div>
  );
}
