// Template pictures are the pictures under public/data/projects, and the image
// library's pictures under public/elements/images work the same way, so this
// module means both. They come from the web: on the web from the site, and in
// the desktop app through src-tauri/src/web_files.rs, which downloads one the
// first time the page asks for it. Until a picture has arrived, the artboard
// shows a hole where it goes, so this module:
//
// - lets a capture wait for every picture on an artboard and name the template
//   pictures that still haven't loaded (`waitForArtboardPictures`), so an
//   export says so instead of saving a phone with an empty screen
//   (exportRaster.ts). A template picture that failed is asked for again first.
//   That covers each <img> on the artboard (a lazy one is told to load now,
//   since an artboard off screen has asked for nothing yet), each 3D device's
//   renderer, which has to start before its phone exists, and each picture a
//   renderer draws itself, which loads through `loadDrawnPicture` (the 3D
//   devices draw their screen on a WebGL canvas). Video export loads its
//   background through `loadTemplatePicture`, which refuses the same way.
//   A whole artboard's capture also refuses for a picture stored on this
//   device that's gone or unreadable (`lostPictures`), so an uploaded
//   screenshot that went with the browser's data doesn't export as an empty
//   phone either.
// - asks again for every template picture that failed when the computer comes
//   back online or the window comes back to the front (`watchForReconnect`),
//   so the canvas recovers without reloading the editor. A request on its way
//   when the computer comes back online that fails just after is asked for
//   again too, an <img>'s by watchForReconnect and a drawn one's by
//   loadDrawnPicture.
// - finds the template pictures that saved projects use
//   (`collectTemplatePictures`), so the desktop app can download them once per
//   launch (`prefetchTemplatePictures`). After an update from a version that
//   carried every picture, those projects keep working offline once the app
//   has been opened online.
// - lets adding a picture wait until it's here (`pictureReadyToAdd`), so a
//   click, a drop or an agent never adds an empty layer.

import { BASE_PATH, withBasePath } from '@/lib/basePath';

const PICTURE = /\.(png|jpe?g|webp|gif|avif)$/i;
/** Where the pictures that come from the web live: the templates' and the image library's. */
const PREFIXES = ['/data/projects/', '/elements/images/'];
const fromTheWeb = (path: string) => PREFIXES.some((prefix) => path.startsWith(prefix));
/** Added to a picture's address to ask for it again past the browser's memory of the failure. */
const RETRY_PARAM = 'picture-retry';
/** How long a capture waits for an artboard's pictures before it gives up on them. */
const PICTURE_WAIT_MS = 60_000;
/** Set on the element of a renderer that draws its own picture: loading, loaded or failed. */
const DRAWN_STATE = 'data-picture';
/** The picture that renderer draws. */
const DRAWN_SOURCE = 'data-picture-src';
/** Set on a 3D device's element (DeviceFrameElement): the picture its renderer will draw, or empty. */
const DEVICE_3D = 'data-device3d';
/** Set by a 3D device's renderer on its own element once it has started: ready, or unavailable without WebGL. */
const RENDERER = 'data-renderer';
/** Set on a board element whose stored picture or recording is still being read here, or gone (mediaStore.ts StoredPictureState). */
const STORED = 'data-stored-picture';
/** Editor chrome on a board, which no capture copies. */
const CHROME = '[data-export-exclude], [data-interaction-handle]';

/** Thrown by a capture when template pictures on the artboard haven't loaded. */
export class MissingPicturesError extends Error {
  readonly paths: string[];

  constructor(paths: string[]) {
    super('Some pictures in this artboard haven\'t loaded yet. Check your internet connection and export again.');
    this.name = 'MissingPicturesError';
    this.paths = paths;
  }
}

/** A picture on an artboard that waiting won't bring: gone from this device, or there and unreadable. */
export interface LostPicture {
  /** The element it belongs to, or null for the artboard's background. */
  elementId: string | null;
  reason: 'gone' | 'unreadable';
}

/**
 * Thrown by a capture when a picture stored on this device is gone from it
 * (the browser's data was cleared, or it didn't download when the project
 * was opened) or can't be read. Its element would otherwise export as an
 * empty phone or a placeholder.
 */
export class LostPicturesError extends Error {
  readonly pictures: LostPicture[];
  readonly reason: LostPicture['reason'];

  constructor(pictures: LostPicture[]) {
    const one = pictures.length === 1;
    const reason = pictures.some((picture) => picture.reason === 'gone') ? 'gone' : 'unreadable';
    super(
      reason === 'gone'
        ? `${one ? 'A picture in this artboard is' : 'Some pictures in this artboard are'} no longer on this device. Add ${one ? 'it' : 'them'} again, then export.`
        : `${one ? "A picture in this artboard can't" : "Some pictures in this artboard can't"} be read. Add ${one ? 'it' : 'them'} again, then export.`
    );
    this.name = 'LostPicturesError';
    this.pictures = pictures;
    this.reason = reason;
  }
}

/** The template or library picture an address points at (`/data/projects/...`, `/elements/images/...`), or null. */
export function templatePicturePath(src: string, pageUrl: string): string | null {
  if (!src) return null;
  let url: URL;
  let page: URL;
  try {
    page = new URL(pageUrl);
    url = new URL(src, page);
  } catch {
    return null;
  }
  if (url.origin !== page.origin) return null;
  let path: string;
  try {
    path = decodeURIComponent(url.pathname);
  } catch {
    return null;
  }
  if (BASE_PATH && path.startsWith(`${BASE_PATH}/`)) path = path.slice(BASE_PATH.length);
  return fromTheWeb(path) && PICTURE.test(path) ? path : null;
}

/**
 * Adds every template picture `value` names to `into`. Saved projects keep a
 * picture as its path, so any string that is exactly one counts; a false match
 * costs nothing, since the desktop app downloads only the pictures its build
 * left out.
 */
export function collectTemplatePictures(value: unknown, into: Set<string>): void {
  const stack: unknown[] = [value];
  while (stack.length) {
    const item = stack.pop();
    if (typeof item === 'string') {
      const path = BASE_PATH && PREFIXES.some((prefix) => item.startsWith(`${BASE_PATH}${prefix}`)) ? item.slice(BASE_PATH.length) : item;
      if (fromTheWeb(path) && path.length < 300 && PICTURE.test(path) && !/[?#]/.test(path)) into.add(path);
    } else if (Array.isArray(item)) {
      for (const entry of item) stack.push(entry);
    } else if (item && typeof item === 'object') {
      for (const entry of Object.values(item)) stack.push(entry);
    }
  }
}

function pageUrl(): string {
  return window.location.href;
}

function failed(image: HTMLImageElement): boolean {
  return image.complete && !!image.getAttribute('src') && image.naturalWidth === 0;
}

function shows(image: HTMLImageElement): string | null {
  return templatePicturePath(image.getAttribute('src') ?? '', pageUrl());
}

/** The address again, with a mark that gets past the browser's memory of a failure. */
function retryAddress(src: string): string {
  const url = new URL(src, pageUrl());
  url.searchParams.set(RETRY_PARAM, String(Date.now()));
  return url.origin === window.location.origin ? `${url.pathname}${url.search}` : url.href;
}

/** Whether the address is on another site than the page (http or https only). */
function fromAnotherSite(address: string): boolean {
  try {
    const url = new URL(address, pageUrl());
    return (url.protocol === 'http:' || url.protocol === 'https:') && url.origin !== window.location.origin;
  } catch {
    return false;
  }
}

/** Starts loading the image's picture again. */
function askAgain(image: HTMLImageElement): void {
  const src = image.getAttribute('src');
  if (src) image.setAttribute('src', retryAddress(src));
}

interface Drawn {
  retry: () => void;
  done: Promise<void>;
}

/**
 * How many times the computer has come back online. A request already on its
 * way then can still fail a moment later, after the "online" event that asks
 * failed pictures again has passed. A failure is checked against this count,
 * and one that crossed a reconnect is asked for again at once.
 */
let reconnects = 0;
let countingReconnects = false;

/** Starts the count, once, before the first drawn picture is asked for. */
function countReconnects(): void {
  if (countingReconnects || typeof window === 'undefined' || typeof window.addEventListener !== 'function') return;
  countingReconnects = true;
  window.addEventListener('online', () => {
    reconnects += 1;
  });
}

const drawn = new WeakMap<Element, Drawn>();

function drawnPath(owner: Element): string | null {
  return templatePicturePath(owner.getAttribute(DRAWN_SOURCE) ?? '', pageUrl());
}

/**
 * Loads the picture a renderer draws itself, such as a 3D device's screen on
 * its WebGL canvas, and marks `owner`, the renderer's element on the
 * artboard, with how it's going. A capture then waits for it and a template
 * picture that failed is asked for again, as with an <img> on the artboard.
 * `onLoad` gets the loaded image. Returns a function that stops it.
 */
export function loadDrawnPicture(owner: HTMLElement, src: string, onLoad: (image: HTMLImageElement) => void): () => void {
  countReconnects();
  let stopped = false;
  let image: HTMLImageElement | null = null;
  let settle = () => {};
  const entry: Drawn = {
    retry: () => start(retryAddress(withBasePath(src))),
    done: Promise.resolve(),
  };
  // `again` is a request that failed across a reconnect, asked for once more:
  // a capture waiting on the first one waits on for this one.
  function start(address: string, again = false) {
    if (stopped) return;
    if (!again) settle();
    owner.setAttribute(DRAWN_STATE, 'loading');
    if (!again) {
      entry.done = new Promise<void>((resolve) => {
        settle = resolve;
      });
    }
    const askedAfter = reconnects;
    const loading = new window.Image();
    // WebGL refuses a picture from another site that came without CORS: the
    // screen draws black while the picture counts as loaded, and a capture
    // took it. Asked for with CORS, it draws, or it fails and a capture names it.
    if (fromAnotherSite(address)) loading.crossOrigin = 'anonymous';
    image = loading;
    loading.onload = () => {
      if (stopped || image !== loading) return;
      owner.setAttribute(DRAWN_STATE, 'loaded');
      onLoad(loading);
      settle();
    };
    loading.onerror = () => {
      if (stopped || image !== loading) return;
      if (reconnects !== askedAfter) {
        start(retryAddress(withBasePath(src)), true);
        return;
      }
      owner.setAttribute(DRAWN_STATE, 'failed');
      settle();
    };
    loading.src = address;
  }
  owner.setAttribute(DRAWN_SOURCE, src);
  drawn.set(owner, entry);
  start(withBasePath(src));
  return () => {
    stopped = true;
    if (image) {
      image.onload = null;
      image.onerror = null;
    }
    settle();
    if (drawn.get(owner) === entry) {
      drawn.delete(owner);
      owner.removeAttribute(DRAWN_STATE);
      owner.removeAttribute(DRAWN_SOURCE);
    }
  };
}

function drawnOwners(root: ParentNode): HTMLElement[] {
  return Array.from(root.querySelectorAll<HTMLElement>(`[${DRAWN_STATE}]`));
}

/**
 * 3D devices whose renderer hasn't started: until it has, the device is not
 * on the artboard at all, phone and picture both. A renderer that can't run
 * here marks itself unavailable and counts as started, since waiting won't
 * bring it.
 */
function renderersNotStarted(root: ParentNode): Element[] {
  return Array.from(root.querySelectorAll(`[${DEVICE_3D}]`)).filter((device) => !device.querySelector(`[${RENDERER}]`));
}

async function renderersStarted(root: ParentNode, until: number): Promise<void> {
  while (renderersNotStarted(root).length && Date.now() < until) {
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
}

/** What a 3D device that never started is called in a refusal: its picture, or what it is. */
function notStartedName(device: Element): string {
  const picture = device.getAttribute(DEVICE_3D) ?? '';
  return templatePicturePath(picture, pageUrl()) ?? (picture && !picture.startsWith('data:') ? picture : 'a 3D device');
}

/** How many template pictures under `node` are still loading or failed, with the stored ones still being read. */
export function pendingTemplatePictures(node: ParentNode): number {
  let pending = 0;
  for (const image of Array.from(node.querySelectorAll('img'))) {
    if (shows(image) && (!image.complete || image.naturalWidth === 0)) pending += 1;
  }
  for (const owner of drawnOwners(node)) {
    if (drawnPath(owner) && owner.getAttribute(DRAWN_STATE) !== 'loaded') pending += 1;
  }
  return pending + renderersNotStarted(node).length + storedBeingRead(node).length;
}

/**
 * Whether `node` is a whole artboard (Artboard.tsx's `data-artboard-dom-id`).
 * Only an artboard's capture refuses for a picture that isn't a template
 * picture: one from the web that failed, or one this device holds that's
 * gone or unreadable. A Growth report's sheet, say, draws on without a
 * store's icon that didn't load.
 */
export function isArtboardNode(node: ParentNode): boolean {
  return typeof Element !== 'undefined' && node instanceof Element && node.hasAttribute('data-artboard-dom-id');
}

/** Board elements whose stored picture is still being read from this device. */
function storedBeingRead(root: ParentNode): Element[] {
  return Array.from(root.querySelectorAll(`[${STORED}="reading"]`));
}

async function storedPicturesRead(root: ParentNode, until: number): Promise<void> {
  while (storedBeingRead(root).length && Date.now() < until) {
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

/** Whether `element` is editor chrome, which no capture copies. */
function inChrome(element: Element): boolean {
  return !!element.closest(CHROME);
}

/** The element on the artboard `node` sits in, or null for the artboard's own background. */
function elementIdOf(node: Element): string | null {
  return node.closest('[data-element-id]')?.getAttribute('data-element-id') ?? null;
}

/**
 * Whether an <img> that isn't a template picture failed: complete with no
 * size, and refusing to decode. The decode settles it, since an SVG with no
 * size of its own loads with no size too.
 */
async function failedToShow(image: HTMLImageElement): Promise<boolean> {
  if (!image.getAttribute('src') || !image.complete || image.naturalWidth > 0) return false;
  try {
    await image.decode();
    return false;
  } catch {
    return true;
  }
}

/** Whether an address is a picture this device holds (blob:, data:) rather than one fetched from the web. */
function heldHere(src: string): boolean {
  return /^(blob|data):/i.test(src.trim());
}

/**
 * The pictures under `node` that waiting won't bring, after
 * waitForArtboardPictures: a stored picture gone from this device, and one
 * this device holds that failed to load (a damaged or unreadable file). Each
 * would otherwise export as an empty screen or the element's placeholder.
 */
export async function lostPictures(node: ParentNode): Promise<LostPicture[]> {
  const lost: LostPicture[] = [];
  for (const element of Array.from(node.querySelectorAll(`[${STORED}="gone"]`))) {
    if (!inChrome(element)) lost.push({ elementId: elementIdOf(element), reason: 'gone' });
  }
  for (const image of Array.from(node.querySelectorAll('img'))) {
    const src = image.getAttribute('src') ?? '';
    if (!heldHere(src) || inChrome(image)) continue;
    if (await failedToShow(image)) lost.push({ elementId: elementIdOf(image), reason: 'unreadable' });
  }
  for (const owner of drawnOwners(node)) {
    const src = owner.getAttribute(DRAWN_SOURCE) ?? '';
    if (heldHere(src) && owner.isConnected && owner.getAttribute(DRAWN_STATE) === 'failed') {
      lost.push({ elementId: elementIdOf(owner), reason: 'unreadable' });
    }
  }
  return lost;
}

/** Asks again for every template picture under `root` that failed. Returns how many. */
export function retryFailedTemplatePictures(root: ParentNode = document): number {
  let asked = 0;
  for (const image of Array.from(root.querySelectorAll('img'))) {
    if (failed(image) && shows(image)) {
      askAgain(image);
      asked += 1;
    }
  }
  for (const owner of drawnOwners(root)) {
    if (owner.getAttribute(DRAWN_STATE) === 'failed' && drawnPath(owner)) {
      drawn.get(owner)?.retry();
      asked += 1;
    }
  }
  return asked;
}

/**
 * Asks again for failed template pictures whenever the app is back online or
 * in front. A picture still on its way when the computer comes back online can
 * fail a moment after, and is asked for again then.
 */
export function watchForReconnect(): () => void {
  const retry = () => {
    retryFailedTemplatePictures();
  };
  const online = () => {
    retry();
    for (const image of Array.from(document.querySelectorAll('img'))) {
      if (image.complete || !shows(image)) continue;
      image.addEventListener('error', () => askAgain(image), { once: true });
    }
  };
  window.addEventListener('online', online);
  window.addEventListener('focus', retry);
  return () => {
    window.removeEventListener('online', online);
    window.removeEventListener('focus', retry);
  };
}

function byDeadline(done: Promise<void>, deadline: number): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, Math.max(0, deadline - Date.now()));
    void done.then(() => {
      clearTimeout(timer);
      resolve();
    });
  });
}

function settled(image: HTMLImageElement, deadline: number): Promise<void> {
  return new Promise((resolve) => {
    const done = () => {
      clearTimeout(timer);
      image.removeEventListener('load', done);
      image.removeEventListener('error', done);
      resolve();
    };
    image.addEventListener('load', done);
    image.addEventListener('error', done);
    const timer = setTimeout(done, Math.max(0, deadline - Date.now()));
    if (image.complete) done();
  });
}

/**
 * Waits until every picture on the artboard has loaded or failed, asking again
 * first for template pictures that failed earlier, and until the pictures
 * stored on this device have been read. Returns the template pictures that
 * still aren't showing, and on a whole artboard any other picture from the
 * web too. A picture shows only after its load event (DeviceFrameElement
 * keeps a phone's screen hidden until then), so a capture taken before this
 * resolves can lose it. lostPictures then names the stored ones that won't
 * come.
 */
export async function waitForArtboardPictures(node: ParentNode, timeoutMs = PICTURE_WAIT_MS): Promise<string[]> {
  const deadline = Date.now() + timeoutMs;
  // A picture stored on this device has no <img> until it has been read.
  await storedPicturesRead(node, deadline);
  // An artboard off screen hasn't asked for its lazy pictures yet, and waiting
  // for their load events alone would wait for nothing.
  for (const image of Array.from(node.querySelectorAll('img'))) {
    if (image.loading === 'lazy' && !image.complete) image.loading = 'eager';
  }
  await renderersStarted(node, deadline);
  retryFailedTemplatePictures(node);
  const images = Array.from(node.querySelectorAll('img'));
  const owners = drawnOwners(node);
  await Promise.all([
    ...images.map((image) => settled(image, deadline)),
    ...owners.map((owner) => byDeadline(drawn.get(owner)?.done ?? Promise.resolve(), deadline)),
  ]);
  // The pictures' own load handlers ran before ours resolved; let anything
  // they queued settle too.
  await Promise.resolve();
  const missing = new Set<string>();
  const artboard = isArtboardNode(node);
  for (const image of images) {
    const path = shows(image);
    if (path && (!image.complete || image.naturalWidth === 0)) missing.add(path);
    // On an artboard, any other picture from the web too (one this device
    // holds is lostPictures').
    const src = image.getAttribute('src') ?? '';
    if (!artboard || path || !src || heldHere(src) || inChrome(image) || !image.isConnected) continue;
    if (!image.complete || (await failedToShow(image))) missing.add(src);
  }
  for (const owner of owners) {
    if (!owner.isConnected || owner.getAttribute(DRAWN_STATE) === 'loaded') continue;
    const path = drawnPath(owner);
    if (path) {
      missing.add(path);
      continue;
    }
    // On an artboard, a picture from the web a renderer draws (a 3D phone's
    // screen) too, as for an <img> above.
    const src = owner.getAttribute(DRAWN_SOURCE) ?? '';
    if (artboard && src && !heldHere(src) && !inChrome(owner)) missing.add(src);
  }
  for (const device of renderersNotStarted(node)) missing.add(notStartedName(device));
  return [...missing];
}

/**
 * Loads a picture outside the artboard, as video export does for a board's
 * background. A template picture that fails is asked for once more, then
 * refused with MissingPicturesError, so the export stops instead of leaving
 * it out; any other picture that fails resolves to null, as before.
 */
export async function loadTemplatePicture(url: string): Promise<HTMLImageElement | null> {
  const load = async (address: string) => {
    const image = new Image();
    image.crossOrigin = 'anonymous';
    image.src = address;
    await image.decode();
    return image;
  };
  try {
    return await load(url);
  } catch {
    const path = templatePicturePath(url, pageUrl());
    if (!path) return null;
    try {
      return await load(retryAddress(url));
    } catch {
      throw new MissingPicturesError([path]);
    }
  }
}

/**
 * Asks for each picture once, a few at a time, so the desktop app downloads
 * and keeps it. Read each response to the end so WebKit can finish its native
 * URL scheme task. The page asks again for a failed picture when it shows it.
 */
export async function prefetchTemplatePictures(paths: Iterable<string>, atOnce = 3): Promise<void> {
  const queue = [...paths];
  const worker = async () => {
    for (let path = queue.shift(); path; path = queue.shift()) {
      try {
        const response = await fetch(withBasePath(path), { cache: 'no-store' });
        await response.arrayBuffer();
      } catch {
        // Offline or refused; the page asks again when it shows the picture.
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(atOnce, queue.length) }, worker));
}

/** Whether `src` is a template or library picture, which may have to download before it shows. */
export function isWebPicture(src: string): boolean {
  // Outside a page (the MCP tools' tests run in Node), any origin reads a path the same way.
  const page = typeof window === 'undefined' ? 'http://localhost/' : pageUrl();
  return templatePicturePath(src.startsWith('/') ? withBasePath(src) : src, page) !== null;
}

/** How a wait for a picture ended: it's here, it failed, or it was still on its way at the deadline. */
export type PictureWait = 'ready' | 'failed' | 'waiting';

/**
 * Waits for a picture about to be added to an artboard. A template or library
 * picture is loaded first, which downloads it in the desktop app; any other
 * picture counts as ready at once. With `timeoutMs`, the wait ends at that
 * deadline with 'waiting' while the download carries on, so a call with a time
 * limit of its own can answer in time (the MCP tools).
 */
export async function waitForPicture(src: string, timeoutMs?: number): Promise<PictureWait> {
  if (!isWebPicture(src)) return 'ready';
  const load = loadTemplatePicture(src.startsWith('/') ? withBasePath(src) : src).then(
    (image): PictureWait => (image ? 'ready' : 'failed'),
    (): PictureWait => 'failed'
  );
  if (timeoutMs === undefined) return load;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<PictureWait>((done) => {
    timer = setTimeout(() => done('waiting'), timeoutMs);
  });
  return Promise.race([load, deadline]).finally(() => clearTimeout(timer));
}

/**
 * Whether a picture about to be added to an artboard can show, waiting for a
 * template or library picture to load first, so adding one never leaves an
 * empty layer; false when it can't be had, offline say.
 */
export async function pictureReadyToAdd(src: string): Promise<boolean> {
  return (await waitForPicture(src)) === 'ready';
}
