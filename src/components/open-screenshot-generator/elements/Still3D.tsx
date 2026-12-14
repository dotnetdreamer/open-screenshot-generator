"use client";
// 3D devices drawn once and kept as pictures, for a surface that shows many
// boards at once and never changes them: the store listing preview.
//
// Every live 3D device holds a WebGL context, and browsers keep about 16
// before they drop the oldest, which blanks that device. Such a surface used
// to draw the devices past a budget flat, so a phone set across two
// screenshots lost its angle at the seam. Here each device takes a turn: its
// renderer draws one frame, the frame is copied onto a plain canvas, and the
// renderer is unmounted, which frees its context (Device3DRenderer and
// DeviceStudioRenderer both force the loss on cleanup). Two draw at a time.
// A device kept without its screen, because the picture failed to load or was
// still loading when the wait ran out, is drawn again when the app is back
// online or in front, as the editor asks again for a failed picture
// (watchForReconnect in templatePictures.ts).

import React, { createContext, useContext, useEffect, useRef, useState } from 'react';
import { retryFailedTemplatePictures } from '@/lib/templatePictures';

/** On for a surface whose 3D devices are drawn once and kept (StoreListingPreview). Off everywhere else. */
export const Still3DContext = createContext(false);

/** How many renderers draw at once. */
const AT_ONCE = 2;
/** How long a renderer may take before what it has drawn is kept anyway, so one stuck picture can't hold the queue. */
const GIVE_UP_MS = 15_000;

let drawing = 0;
const waiting: Array<() => void> = [];

/** Waits for a turn to draw. Call what it resolves to once the drawing is done. */
function takeTurn(): Promise<() => void> {
  return new Promise((resolve) => {
    const start = () => {
      drawing += 1;
      let released = false;
      resolve(() => {
        if (released) return;
        released = true;
        drawing -= 1;
        waiting.shift()?.();
      });
    };
    if (drawing < AT_ONCE) start();
    else waiting.push(start);
  });
}

/**
 * Whether the renderer under `root` has drawn all it will: started, and its
 * screen's picture loaded or failed (the marks loadDrawnPicture and the
 * renderers set, templatePictures.ts). A screen still being read from this
 * device waits as well.
 */
function drawnState(root: HTMLElement): 'drawn' | 'waiting' {
  if (root.closest('[data-stored-picture="reading"]')) return 'waiting';
  const renderer = root.querySelector('[data-renderer]');
  if (!renderer) return 'waiting';
  if (renderer.getAttribute('data-renderer') !== 'ready') return 'drawn';
  if (!renderer.hasAttribute('data-picture-src')) return 'drawn';
  const picture = renderer.getAttribute('data-picture');
  return picture === 'loaded' || picture === 'failed' ? 'drawn' : 'waiting';
}

/** Whether the renderer under `root` has a screen picture that didn't load. */
function lacksScreen(root: HTMLElement): boolean {
  const renderer = root.querySelector('[data-renderer]');
  return !!renderer?.hasAttribute('data-picture-src') && renderer.getAttribute('data-picture') !== 'loaded';
}

/** A plain canvas with the WebGL canvas's pixels and its place in the box. */
function copyOf(source: HTMLCanvasElement): HTMLCanvasElement {
  const copy = document.createElement('canvas');
  copy.width = source.width;
  copy.height = source.height;
  copy.style.cssText = source.style.cssText;
  copy.getContext('2d')?.drawImage(source, 0, 0);
  return copy;
}

/** A number that goes up whenever one of `values` is a different value or object from the last render's. */
function useVersion(values: readonly unknown[]): number {
  const ref = useRef({ values, version: 0 });
  const last = ref.current;
  if (last.values.length !== values.length || values.some((value, i) => !Object.is(value, last.values[i]))) {
    ref.current = { values, version: last.version + 1 };
  }
  return ref.current.version;
}

/**
 * A 3D device's renderer, live, or drawn once inside a Still3DContext.
 * `from` is what the drawing is made from, such as the element and its
 * screen. When one of them changes the device is drawn again, and the old
 * picture stays up until the new one is ready.
 */
export function Still3D({ from, children }: { from: readonly unknown[]; children: React.ReactNode }) {
  const still = useContext(Still3DContext);
  if (!still) return <>{children}</>;
  return <StillPicture from={from}>{children}</StillPicture>;
}

function StillPicture({ from, children }: { from: readonly unknown[]; children: React.ReactNode }) {
  // Goes up to draw a device again whose screen was missing.
  const [retries, setRetries] = useState(0);
  const drawKey = useVersion([...from, retries]);
  const pictureRef = useRef<HTMLDivElement>(null);
  const holderRef = useRef<HTMLDivElement>(null);
  // The key the picture on show was drawn with, and the one the renderer is drawing now.
  const [shownKey, setShownKey] = useState<number | null>(null);
  const [drawingKey, setDrawingKey] = useState<number | null>(null);
  // The picture on show was kept without its screen.
  const [missing, setMissing] = useState(false);

  useEffect(() => {
    if (!missing) return;
    const again = () => setRetries((value) => value + 1);
    window.addEventListener('online', again);
    window.addEventListener('focus', again);
    return () => {
      window.removeEventListener('online', again);
      window.removeEventListener('focus', again);
    };
  }, [missing]);

  useEffect(() => {
    if (shownKey === drawKey) return;
    let cancelled = false;
    let release: (() => void) | null = null;
    void takeTurn().then((done) => {
      if (cancelled) {
        done();
        return;
      }
      release = done;
      setDrawingKey(drawKey);
    });
    return () => {
      cancelled = true;
      release?.();
      setDrawingKey(null);
    };
  }, [drawKey, shownKey]);

  // Watches the renderer until it has drawn everything, then keeps a copy.
  useEffect(() => {
    const holder = holderRef.current;
    if (drawingKey === null || !holder) return;
    let done = false;
    // A redraw asks once more for a screen that failed, past the browser's
    // memory of the failure.
    let askedAgain = retries === 0;
    const keep = () => {
      if (done) return;
      done = true;
      const source = holder.querySelector('canvas');
      const picture = pictureRef.current;
      if (picture) picture.replaceChildren(...(source ? [copyOf(source)] : []));
      setMissing(lacksScreen(holder));
      setShownKey(drawingKey);
    };
    const check = () => {
      if (drawnState(holder) !== 'drawn') return;
      if (!askedAgain && lacksScreen(holder)) {
        askedAgain = true;
        if (retryFailedTemplatePictures(holder) > 0) return;
      }
      keep();
    };
    const observer = new MutationObserver(check);
    observer.observe(holder, { subtree: true, childList: true, attributes: true });
    // Its stored screen is read on the element above this one.
    const element = holder.closest('[data-stored-picture]');
    if (element) observer.observe(element, { attributes: true, attributeFilter: ['data-stored-picture'] });
    check();
    const timer = window.setTimeout(keep, GIVE_UP_MS);
    return () => {
      done = true;
      observer.disconnect();
      window.clearTimeout(timer);
    };
    // `retries` is read when a drawing starts, which a new key always is.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [drawingKey]);

  return (
    <div style={{ position: 'relative', width: '100%', height: '100%', pointerEvents: 'none' }} data-still-3d={shownKey === drawKey ? 'drawn' : 'drawing'}>
      <div ref={pictureRef} data-still-picture style={{ position: 'absolute', inset: 0 }} />
      {drawingKey !== null && (
        <div ref={holderRef} style={{ position: 'absolute', inset: 0 }}>
          {children}
        </div>
      )}
    </div>
  );
}
