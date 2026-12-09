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
// - asks again for every template picture that failed when the computer comes
//   back online or the window comes back to the front (`watchForReconnect`),
//   so the canvas recovers without reloading the editor.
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

/** Thrown by a capture when template pictures on the artboard haven't loaded. */
export class MissingPicturesError extends Error {
  readonly paths: string[];

  constructor(paths: string[]) {
    super('Some pictures in this artboard haven\'t loaded yet. Check your internet connection and export again.');
    this.name = 'MissingPicturesError';
    this.paths = paths;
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

/** Starts loading the image's picture again. */
function askAgain(image: HTMLImageElement): void {
  const src = image.getAttribute('src');
  if (src) image.setAttribute('src', retryAddress(src));
}

interface Drawn {
  retry: () => void;
  done: Promise<void>;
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
  let stopped = false;
  let image: HTMLImageElement | null = null;
  let settle = () => {};
  const entry: Drawn = {
    retry: () => start(retryAddress(withBasePath(src))),
    done: Promise.resolve(),
  };
  function start(address: string) {
    if (stopped) return;
    settle();
    owner.setAttribute(DRAWN_STATE, 'loading');
    entry.done = new Promise<void>((resolve) => {
      settle = resolve;
    });
    const loading = new window.Image();
    image = loading;
    loading.onload = () => {
      if (stopped || image !== loading) return;
      owner.setAttribute(DRAWN_STATE, 'loaded');
      onLoad(loading);
      settle();
    };
    loading.onerror = () => {
      if (stopped || image !== loading) return;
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

/** How many template pictures under `node` are still loading or failed. */
export function pendingTemplatePictures(node: ParentNode): number {
  let pending = 0;
  for (const image of Array.from(node.querySelectorAll('img'))) {
    if (shows(image) && (!image.complete || image.naturalWidth === 0)) pending += 1;
  }
  for (const owner of drawnOwners(node)) {
    if (drawnPath(owner) && owner.getAttribute(DRAWN_STATE) !== 'loaded') pending += 1;
  }
  return pending + renderersNotStarted(node).length;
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

/** Asks again for failed template pictures whenever the app is back online or in front. */
export function watchForReconnect(): () => void {
  const retry = () => {
    retryFailedTemplatePictures();
  };
  window.addEventListener('online', retry);
  window.addEventListener('focus', retry);
  return () => {
    window.removeEventListener('online', retry);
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
 * first for template pictures that failed earlier. Returns the template
 * pictures that still aren't showing. A picture shows only after its load
 * event (DeviceFrameElement keeps a phone's screen hidden until then), so a
 * capture taken before this resolves can lose it.
 */
export async function waitForArtboardPictures(node: ParentNode, timeoutMs = PICTURE_WAIT_MS): Promise<string[]> {
  const deadline = Date.now() + timeoutMs;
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
  for (const image of images) {
    const path = shows(image);
    if (path && (!image.complete || image.naturalWidth === 0)) missing.add(path);
  }
  for (const owner of owners) {
    const path = drawnPath(owner);
    if (path && owner.isConnected && owner.getAttribute(DRAWN_STATE) !== 'loaded') missing.add(path);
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
