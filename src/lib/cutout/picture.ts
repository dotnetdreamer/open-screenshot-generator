// Pictures in and out of the background remover: decoding a file into RGBA
// at a working size, and encoding the results. Browser only (canvas).

import { inflatesTo } from '@/lib/zlibCount';

/**
 * The longest side a picture is worked on at. A cut-out goes into a store
 * screenshot, the tallest of which is 2868 pixels, and every buffer here is
 * width times height times four bytes: a 12 megapixel photo at full size is
 * 48 MB a copy, and the Mac app's web view has been killed at about 500 MB.
 */
export const WORKING_SIDE = 3072;

export interface WorkingPicture {
  rgba: Uint8ClampedArray;
  width: number;
  height: number;
  /** True when some pixel is not fully opaque. */
  hasAlpha: boolean;
}

function canvasOf(width: number, height: number): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  return canvas;
}

/** WebKit keeps a canvas's memory until it is resized, so every one made here is let go this way. */
export function releaseCanvas(canvas: HTMLCanvasElement): void {
  canvas.width = 0;
  canvas.height = 0;
}

/** The size a picture is worked on at, keeping its shape. */
export function workingSize(width: number, height: number, maxSide = WORKING_SIDE): { width: number; height: number } {
  const scale = Math.min(1, maxSide / Math.max(width, height));
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

/** Colour channels for each PNG colour type: grey, RGB, palette, grey and alpha, RGBA. */
const PNG_CHANNELS: Record<number, number> = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 };

/** Adam7's seven passes: where each starts and how far apart its pixels are, across and down. */
const ADAM7 = [
  [0, 0, 8, 8],
  [4, 0, 8, 8],
  [0, 4, 4, 8],
  [2, 0, 4, 4],
  [0, 2, 2, 4],
  [1, 0, 2, 2],
  [0, 1, 1, 2],
] as const;

/** The bytes a PNG's image data inflates to: every row of every pass, each with its filter byte. */
function pngDataBytes(width: number, height: number, bitDepth: number, colourType: number, interlaced: boolean): number {
  const bits = bitDepth * (PNG_CHANNELS[colourType] ?? 0);
  const rows = (w: number, h: number) => (w > 0 && h > 0 ? h * (1 + Math.ceil((w * bits) / 8)) : 0);
  if (!interlaced) return rows(width, height);
  return ADAM7.reduce(
    (sum, [x, y, dx, dy]) => sum + rows(Math.ceil((width - x) / dx), Math.ceil((height - y) / dy)),
    0
  );
}

/** How much of a PNG is read at once while it's checked. */
const READ_WINDOW = 1 << 20;

/** A file read in order, a window at a time: never the whole of it in memory. */
class FileInOrder {
  private window: Uint8Array = new Uint8Array(0);
  private windowAt = 0;
  /** The next byte to read. */
  private at = 0;

  constructor(private readonly blob: Blob) {}

  /** Up to `most` bytes from here on, null at the end of the file. */
  async read(most: number): Promise<Uint8Array | null> {
    if (this.at >= this.blob.size) return null;
    if (this.at < this.windowAt || this.at >= this.windowAt + this.window.length) {
      this.windowAt = this.at;
      this.window = new Uint8Array(await this.blob.slice(this.at, this.at + READ_WINDOW).arrayBuffer());
      if (!this.window.length) return null;
    }
    const from = this.at - this.windowAt;
    const part = this.window.subarray(from, Math.min(this.window.length, from + most));
    this.at += part.length;
    return part;
  }

  /** Exactly `n` bytes, or null when the file ends first. For a chunk's head and the header's fields: never a length the file gives. */
  async take(n: number): Promise<Uint8Array | null> {
    const out = new Uint8Array(n);
    for (let got = 0; got < n; ) {
      const part = await this.read(n - got);
      if (!part) return null;
      out.set(part, got);
      got += part.length;
    }
    return out;
  }

  /** Past `n` bytes without reading them; false when the file ends before them. */
  skip(n: number): boolean {
    this.at += n;
    return this.at <= this.blob.size;
  }
}

const chunkType = (head: Uint8Array) => String.fromCharCode(head[4], head[5], head[6], head[7]);
const chunkLength = (head: Uint8Array) => new DataView(head.buffer, head.byteOffset, 4).getUint32(0);

/**
 * A PNG's image data from its first IDAT on, a piece at a time, and every
 * chunk after it walked to the end chunk: `end.whole` once that's there.
 */
async function* imageData(file: FileInOrder, firstLength: number, end: { whole: boolean }): AsyncGenerator<Uint8Array> {
  for (let type = 'IDAT', length = firstLength; ; ) {
    if (type === 'IEND') {
      end.whole = file.skip(length + 4);
      return;
    }
    if (type === 'IDAT') {
      for (let left = length; left > 0; ) {
        const part = await file.read(left);
        if (!part) return;
        left -= part.length;
        yield part;
      }
      if (!file.skip(4)) return;
    } else if (!file.skip(length + 4)) return;
    const head = await file.take(8);
    if (!head) return;
    type = chunkType(head);
    length = chunkLength(head);
  }
}

/**
 * Whether `blob` is a PNG that's damaged: cut short, its chunks running past
 * the end or its IEND missing, or holding less image data than its header
 * says, half its rows say. WebKit opens such a file without a word, as a
 * picture with rows missing or nothing in it, and the background remover then
 * saved a cut of half a logo, or called a damaged file see-through all over;
 * Chromium refuses it. The file is read a window at a time and its image
 * data's bytes are counted, never made (zlibCount.ts): inflated, a 4000 x
 * 3000 photo's took 36 MB at once.
 */
export async function isDamagedPng(blob: Blob): Promise<boolean> {
  const file = new FileInOrder(blob);
  const signature = await file.take(PNG_SIGNATURE.length);
  if (!signature || PNG_SIGNATURE.some((byte, i) => signature[i] !== byte)) return false;
  let header: { width: number; height: number; bitDepth: number; colourType: number; interlaced: boolean } | null = null;
  // The chunks before the image data: its header among them.
  for (;;) {
    const head = await file.take(8);
    if (!head) return true;
    const type = chunkType(head);
    const length = chunkLength(head);
    if (type === 'IDAT') {
      if (!header) return true;
      const end = { whole: false };
      const data = imageData(file, length, end);
      const expected = pngDataBytes(header.width, header.height, header.bitDepth, header.colourType, header.interlaced);
      if (!(await inflatesTo(data, expected))) return true;
      // The rest, to its end chunk: the count stops once it has every row.
      for await (const part of data) void part;
      return !end.whole;
    }
    if (type === 'IEND') return true;
    if (type === 'IHDR' && length >= 13) {
      // Its fields are the first 13 bytes. A longer chunk, damaged, is skipped
      // past rather than read: a 16 byte file whose header said 2 MB had 2 MB
      // made for it.
      const body = await file.take(13);
      if (!body || !file.skip(length - 13 + 4)) return true;
      const view = new DataView(body.buffer, body.byteOffset, body.byteLength);
      header = { width: view.getUint32(0), height: view.getUint32(4), bitDepth: body[8], colourType: body[9], interlaced: body[12] === 1 };
    } else if (!file.skip(length + 4)) return true;
  }
}

/** Decodes a picture file into RGBA at its working size, the camera's rotation applied. */
export async function decodePicture(blob: Blob, maxSide = WORKING_SIDE): Promise<WorkingPicture> {
  let bitmap: ImageBitmap;
  try {
    if (await isDamagedPng(blob)) throw new Error('A damaged PNG');
    bitmap = await createImageBitmap(blob, { imageOrientation: 'from-image' });
  } catch {
    throw new Error("That file isn't a photo the app can open. Use a PNG, JPG, WebP or HEIC file");
  }
  try {
    const size = workingSize(bitmap.width, bitmap.height, maxSide);
    const canvas = canvasOf(size.width, size.height);
    try {
      const context = canvas.getContext('2d', { willReadFrequently: true });
      if (!context) throw new Error('This browser could not draw the picture');
      context.imageSmoothingEnabled = true;
      context.imageSmoothingQuality = 'high';
      context.drawImage(bitmap, 0, 0, size.width, size.height);
      const rgba = context.getImageData(0, 0, size.width, size.height).data;
      let hasAlpha = false;
      for (let i = 3; i < rgba.length; i += 4) {
        if (rgba[i] !== 255) {
          hasAlpha = true;
          break;
        }
      }
      return { rgba, width: size.width, height: size.height, hasAlpha };
    } finally {
      releaseCanvas(canvas);
    }
  } finally {
    bitmap.close();
  }
}

/** RGBA drawn at another size, through the browser's own smoothing. */
export function scaleRgba(rgba: Uint8ClampedArray, width: number, height: number, toWidth: number, toHeight: number): Uint8ClampedArray {
  if (toWidth === width && toHeight === height) return rgba;
  const source = canvasOf(width, height);
  const target = canvasOf(toWidth, toHeight);
  try {
    source.getContext('2d')?.putImageData(new ImageData(new Uint8ClampedArray(rgba), width, height), 0, 0);
    const context = target.getContext('2d', { willReadFrequently: true });
    if (!context) throw new Error('This browser could not draw the picture');
    context.imageSmoothingEnabled = true;
    context.imageSmoothingQuality = 'high';
    context.drawImage(source, 0, 0, toWidth, toHeight);
    return context.getImageData(0, 0, toWidth, toHeight).data;
  } finally {
    releaseCanvas(source);
    releaseCanvas(target);
  }
}

/** RGBA to a file: PNG keeps transparency, JPEG is for an opaque photo. */
export async function encodeRgba(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  type: 'image/png' | 'image/jpeg' = 'image/png',
  quality = 0.92
): Promise<Blob> {
  const canvas = canvasOf(width, height);
  try {
    const context = canvas.getContext('2d');
    if (!context) throw new Error('This browser could not draw the picture');
    context.putImageData(new ImageData(new Uint8ClampedArray(rgba), width, height), 0, 0);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, quality));
    if (!blob) throw new Error('The picture could not be saved');
    return blob;
  } finally {
    releaseCanvas(canvas);
  }
}

const PNG_SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10];

/**
 * A picture as PNG bytes: as it is when it is a PNG already, drawn again as
 * one otherwise. A picture kept as it came is kept as a JPEG when it is opaque
 * (add.ts), and Export as PNG has to give a PNG whatever is kept.
 */
export async function asPng(blob: Blob): Promise<Blob> {
  const head = new Uint8Array(await blob.slice(0, PNG_SIGNATURE.length).arrayBuffer());
  if (PNG_SIGNATURE.every((byte, i) => head[i] === byte)) return blob.type === 'image/png' ? blob : new Blob([blob], { type: 'image/png' });
  const bitmap = await createImageBitmap(blob);
  try {
    const canvas = canvasOf(bitmap.width, bitmap.height);
    try {
      const context = canvas.getContext('2d');
      if (!context) throw new Error('This browser could not draw the picture');
      context.drawImage(bitmap, 0, 0);
      const png = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
      if (!png) throw new Error('The picture could not be saved');
      return png;
    } finally {
      releaseCanvas(canvas);
    }
  } finally {
    bitmap.close();
  }
}

/** One byte a pixel (a mask) as a greyscale PNG, the way it is kept. */
export function encodeMask(mask: Uint8Array, width: number, height: number): Promise<Blob> {
  const rgba = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < mask.length; i++) {
    const v = mask[i];
    rgba[i * 4] = v;
    rgba[i * 4 + 1] = v;
    rgba[i * 4 + 2] = v;
    rgba[i * 4 + 3] = 255;
  }
  return encodeRgba(rgba, width, height, 'image/png');
}

/** A mask kept as a greyscale PNG, back to one byte a pixel. */
export async function decodeMask(blob: Blob, width: number, height: number): Promise<Uint8Array> {
  const picture = await decodePicture(blob, Math.max(width, height));
  const mask = new Uint8Array(width * height);
  if (picture.width !== width || picture.height !== height) throw new Error('The saved cut-out does not match its picture');
  for (let i = 0; i < mask.length; i++) mask[i] = picture.rgba[i * 4];
  return mask;
}

/** A small copy for lists and the palette, transparency kept (PNG). */
export async function thumbnailOf(rgba: Uint8ClampedArray, width: number, height: number, side = 256): Promise<Blob> {
  const size = workingSize(width, height, side);
  return encodeRgba(scaleRgba(rgba, width, height, size.width, size.height), size.width, size.height, 'image/png');
}
