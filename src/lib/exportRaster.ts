// The one place a live artboard turns into PNG bytes, and the WebKit fix every
// export path needs.
//
// html-to-image rasterizes by cloning the node, inlining every image it finds
// as a data: URL, serializing the clone into an <svg><foreignObject>, handing
// that SVG to an <img>, and drawing the image onto a canvas. So every raster in
// a board reaches the canvas as a data: subresource of that SVG: template
// photos, uploaded screenshots, and the 3D device too, because html-to-image
// clones a <canvas> as an <img> of canvas.toDataURL().
//
// WebKit paints an SVG-as-image without waiting for those subresources to
// decode (https://bugs.webkit.org/show_bug.cgi?id=39059, open since 2010), and
// nothing reports the loss. In the macOS desktop app, which is a WKWebView, the
// exported PNG therefore came out with the text, the gradients and the CSS
// device chrome intact and *every photo missing*: hollow device screens, no
// background art, no 3D device. The board on screen stayed correct, so the only
// way to notice was to open the file.
//
// Marking each embedded image `decoding="sync"` makes WebKit decode it before
// it paints, which is a fix rather than a delay. It has to be done on the
// serialized markup: the images that go missing include ones html-to-image
// mints itself (the 3D canvas), which never exist on the live board. Measured
// in a WKWebView on macOS 26 at 1290x2796, cold caches, photo + screenshot +
// WebGL canvas: unpatched loses all three on every attempt, patched captures
// all three on the first pass. Chromium never had the bug; the hint costs it
// nothing.
//
// Every raster an artboard can hold today arrives as an <img>, which is why one
// attribute covers a whole board. A raster reached through CSS instead
// (background-image: url(...), mask-image) carries no decoding attribute and
// would quietly reopen the hole on macOS, so keep artboard art in elements.

import { toSvg } from 'html-to-image';
import type { Options } from 'html-to-image/lib/types';
import { ARTBOARD_BACKING } from '@/lib/artboardBackground';
import { resolveFontEmbedCss } from '@/lib/fontEmbed';
import { encodeOpaquePngDataUrl } from '@/lib/pngOpaque';
import { applyPerspectiveWarps, preparePerspectiveWarps } from '@/lib/perspectiveCapture';
import {
  LostPicturesError,
  MissingPicturesError,
  isArtboardNode,
  lostPictures,
  templatePicturePath,
  waitForArtboardPictures,
} from '@/lib/templatePictures';

/** Exactly what html-to-image's toSvg returns. Anything else and we bail. */
const SVG_DATA_URL_PREFIX = 'data:image/svg+xml;charset=utf-8,';

/** html-to-image's own ceiling, so an oversized capture degrades identically. */
const CANVAS_DIMENSION_LIMIT = 16384;

/**
 * Rewrite the serialized capture so every embedded image decodes before the
 * SVG paints. Returns null when the markup is not the shape we expect, so the
 * caller can fall back to plain toPng instead of exporting something mangled.
 */
function withSyncImageDecoding(svgDataUrl: string): string | null {
  if (!svgDataUrl.startsWith(SVG_DATA_URL_PREFIX)) return null;
  const markup = decodeURIComponent(svgDataUrl.slice(SVG_DATA_URL_PREFIX.length));
  // Scoped to the <img> start tag, never to the document as a whole:
  // XMLSerializer escapes a quote inside an attribute value but NOT inside
  // text, so a board whose copy quotes something would have that text deleted
  // from the PNG, and an odd number of quotes in text would splice the markup
  // into invalid XML and lose the capture outright. The attribute run steps
  // over quoted values (which may legally hold a `>`) and stops at the first
  // bare `>`.
  const patched = markup.replace(
    /<img\b((?:[^>"]|"[^"]*")*)/g,
    // Strip before adding: next/image writes decoding="async" and so does
    // html-to-image's canvas clone, and a duplicate attribute is an XML parse
    // error, which would fail the whole capture rather than one image.
    (_match, attributes: string) =>
      `<img decoding="sync"${attributes.replace(/\sdecoding="[^"]*"/g, '')}`
  );
  return SVG_DATA_URL_PREFIX + encodeURIComponent(patched);
}

/** The next frame, or 100 ms where none comes: a covered or minimised window gets no frames. */
export function nextFrame(): Promise<void> {
  return new Promise((done) => {
    const timer = setTimeout(done, 100);
    requestAnimationFrame(() => {
      clearTimeout(timer);
      done();
    });
  });
}

function loadSvgImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    // Same reason as the patch above, one level up: decode the capture before
    // it is drawn, not while it is being drawn.
    image.decoding = 'sync';
    image.loading = 'eager';
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error('The capture could not be rasterized.'));
    image.src = url;
  });
}

// html-to-image's getNodeWidth/getNodeHeight. Only reached when a caller omits
// the size, and it has to agree with the viewport toSvg gave the capture:
// offsetWidth would disagree by the scrollbar and stretch the render.
function borderPx(node: HTMLElement, property: string): number {
  const view = node.ownerDocument.defaultView || window;
  const value = view.getComputedStyle(node).getPropertyValue(property);
  return value ? parseFloat(value.replace('px', '')) : 0;
}

function nodeWidth(node: HTMLElement): number {
  return node.clientWidth + borderPx(node, 'border-left-width') + borderPx(node, 'border-right-width');
}

function nodeHeight(node: HTMLElement): number {
  return node.clientHeight + borderPx(node, 'border-top-width') + borderPx(node, 'border-bottom-width');
}

/** html-to-image's checkCanvasDimensions, so a huge capture clamps the same way. */
function clampCanvas(canvas: HTMLCanvasElement): void {
  const { width, height } = canvas;
  if (width <= CANVAS_DIMENSION_LIMIT && height <= CANVAS_DIMENSION_LIMIT) return;
  if (width > height) {
    canvas.height = Math.round(height * (CANVAS_DIMENSION_LIMIT / width));
    canvas.width = CANVAS_DIMENSION_LIMIT;
  } else {
    canvas.width = Math.round(width * (CANVAS_DIMENSION_LIMIT / height));
    canvas.height = CANVAS_DIMENSION_LIMIT;
  }
}

/**
 * Resolve the node's web fonts here rather than leaving it to html-to-image.
 *
 * Its own pass cannot read a cross-origin stylesheet, and what it does instead
 * is download every font file the whole sheet mentions, for every capture: the
 * app's Google Fonts sheet turned one export into thousands of parallel woff2
 * requests and a wall of net::ERR_INSUFFICIENT_RESOURCES. See fontEmbed.ts.
 *
 * A caller that already has the CSS (videoExport resolves it once and reuses it
 * across dozens of sprites) passes it in and this is a no-op.
 */
async function withEmbeddedFonts(node: HTMLElement, options: Options): Promise<Options> {
  if (options.fontEmbedCSS != null || options.skipFonts) return options;
  try {
    return { ...options, fontEmbedCSS: await resolveFontEmbedCss(node) };
  } catch (error) {
    // Deliberately not falling through to html-to-image's own pass: that is
    // the thing this exists to keep off the network. A capture in the fallback
    // face beats a capture that never finishes.
    console.warn('Could not resolve the fonts for this capture', error);
    return { ...options, fontEmbedCSS: '' };
  }
}

/** html-to-image's options, plus what the app's own last step needs. */
export interface CaptureOptions extends Options {
  /**
   * An app icon: what is see-through in it stays see-through, as the canvas
   * shows it, rather than going over ARTBOARD_BACKING. An icon with nothing
   * see-through is still written without an alpha channel, the way every
   * capture with a background colour is.
   */
  keepSeeThrough?: boolean;
}

/**
 * Capture `node` as a PNG data URL. Drop-in for html-to-image's `toPng` and
 * the only capture entry point the app should call: PNG export, store upload,
 * Discover share, the MCP export tools and the App Preview sprite pass all go
 * through here so none of them can quietly lose images on macOS again.
 */
export async function captureNodeToPng(node: HTMLElement, options: CaptureOptions = {}): Promise<string> {
  const release = holdVisible(node);
  try {
    return await captureShownNode(node, options);
  } finally {
    release();
  }
}

/** Nodes held visible by captures under way: how many hold each, and its own visibility to put back. */
const heldVisible = new WeakMap<HTMLElement, { captures: number; visibility: string }>();

/**
 * Keeps `node` visible until the returned function runs. While another view
 * is in front (Store compliance, Remove background) the editor is
 * `invisible`, and the copy takes every computed style, that one too, so a
 * board captured as it is comes out blank. The view can come to the front at
 * any point of a capture, while it waits for a picture say, so the hold lasts
 * the whole capture. The board sits under the view in front, so none of it
 * shows. Captures of one node that overlap share the hold.
 */
function holdVisible(node: HTMLElement): () => void {
  let held = heldVisible.get(node);
  if (!held) {
    held = { captures: 0, visibility: node.style.visibility };
    heldVisible.set(node, held);
    node.style.visibility = 'visible';
  }
  const hold = held;
  hold.captures += 1;
  return () => {
    hold.captures -= 1;
    if (hold.captures > 0) return;
    heldVisible.delete(node);
    node.style.visibility = hold.visibility;
  };
}

/** Whether any pixel on the canvas is less than fully opaque. */
function hasSeeThrough(context: CanvasRenderingContext2D, canvas: HTMLCanvasElement): boolean {
  const { data } = context.getImageData(0, 0, canvas.width, canvas.height);
  for (let i = 3; i < data.length; i += 4) if (data[i] < 255) return true;
  return false;
}

async function captureShownNode(node: HTMLElement, options: CaptureOptions): Promise<string> {
  // A picture still on its way is a hole in the capture (a phone's screen
  // stays hidden until its picture loads), and template pictures can be
  // downloading or out of reach (templatePictures.ts). Wait for every picture
  // first, and refuse rather than save an artboard with one missing. A
  // picture stored on this device can be gone from it, or unreadable, and its
  // element then shows an empty state: refused too.
  const missing = await waitForArtboardPictures(node);
  const lost = isArtboardNode(node) ? await lostPictures(node) : [];
  if (lost.length) throw new LostPicturesError(lost);
  if (missing.length) throw new MissingPicturesError(missing);
  const capture = await withEmbeddedFonts(node, {
    // The live image can already be on screen when fetching it again for the
    // clone fails. Report the original URL while the rasterizer still has it.
    onResourceFetchError(url) {
      const path = templatePicturePath(url, window.location.href);
      if (path) throw new MissingPicturesError([path]);
    },
    ...options,
  });
  const width = options.width || nodeWidth(node);
  const height = options.height || nodeHeight(node);
  const ratio = options.pixelRatio || window.devicePixelRatio || 1;

  // WebKit paints a capture without perspective, so a perspective phone or a
  // tilted picture would export flat. Where that happens, each one is warped
  // on its own first and swapped in below (perspectiveCapture.ts). Elsewhere
  // this finds nothing to do.
  const density = ((options.canvasWidth || width) * ratio) / width;
  const prepared = await preparePerspectiveWarps(node, capture, density, captureNodeToPng);
  let svgDataUrl: string;
  try {
    svgDataUrl = await toSvg(node, capture);
  } finally {
    prepared.release();
  }
  const warped = prepared.warps.length ? applyPerspectiveWarps(svgDataUrl, prepared.warps) ?? svgDataUrl : svgDataUrl;
  // A future html-to-image could serialize differently. Drawing what the
  // library built is the right failure then: correct everywhere but macOS,
  // rather than blank everywhere.
  const markup = withSyncImageDecoding(warped) ?? warped;

  // Same fallback one step later. If the rewritten markup is somehow not
  // something this browser will parse, rasterize what the library built, so a
  // board that used to export still exports.
  const image = await loadSvgImage(markup).catch(() => loadSvgImage(svgDataUrl));
  // decode() is a hint some engines resolve early; onload has already fired, so
  // a rejection here means nothing beyond "no extra guarantee".
  try {
    await image.decode();
  } catch {
    // proceed with what onload gave us
  }

  const canvas = document.createElement('canvas');
  canvas.width = (options.canvasWidth || width) * ratio;
  canvas.height = (options.canvasHeight || height) * ratio;
  if (!options.skipAutoScale) clampCanvas(canvas);

  const context = canvas.getContext('2d');
  if (!context) throw new Error('This browser could not prepare the export canvas.');
  const paint = () => {
    // Cleared each time, so the second draw below matches the first: drawn
    // over the last one, a see-through background would come out darker.
    context.clearRect(0, 0, canvas.width, canvas.height);
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
  };
  paint();
  // WebKit before 16 (Safari on macOS 10.15) decodes the pictures inside a
  // capture only once it's drawn, decoding="sync" or not: the first draw has
  // them blank and the one after the next frame has them whole (measured in
  // WebKit 15.4, with pictures up to 22 MB). So it's drawn again then, or a
  // Mac on Catalina would export a phone with an empty screen and say nothing.
  if (markup.includes('data%3Aimage')) {
    await nextFrame();
    paint();
  }
  // A video sprite or an app icon layer keeps its transparency. A capture
  // that names a background colour (the board's own, or `transparent` under
  // a gradient: artboardPaint) is a picture for a store, and App Store
  // Connect takes no alpha channel, transparent pixels or not (pngOpaque.ts).
  // So it goes over white, once and after the last draw: a see-through
  // background comes out the same in every browser, and as the editor and
  // the previews show it.
  if (!options.backgroundColor) return canvas.toDataURL();
  // An app icon names its colour too, and went over white with the rest: a
  // see-through icon came out with white corners (keepSeeThrough).
  if (options.keepSeeThrough && hasSeeThrough(context, canvas)) return canvas.toDataURL();
  context.globalCompositeOperation = 'destination-over';
  context.fillStyle = ARTBOARD_BACKING;
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.globalCompositeOperation = 'source-over';
  return (await encodeOpaquePngDataUrl(canvas)) ?? canvas.toDataURL();
}
