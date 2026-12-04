/**
 * A PNG's width and height from its header (the IHDR chunk), read off the
 * start of its base64 without decoding the rest. Null when it isn't a PNG.
 *
 * An export reports the size its file really has: the canvas a capture is
 * drawn on has whole pixels only, so a 1206 px artboard at a quarter of its
 * size comes out 301 px wide, not 302.
 */
export function pngSize(base64: string): { width: number; height: number } | null {
  if (base64.length < 32) return null;
  let head: string;
  try {
    head = atob(base64.slice(0, 32));
  } catch {
    return null;
  }
  if (head.charCodeAt(0) !== 0x89 || head.slice(1, 4) !== 'PNG' || head.slice(12, 16) !== 'IHDR') return null;
  const u32 = (at: number) =>
    ((head.charCodeAt(at) << 24) | (head.charCodeAt(at + 1) << 16) | (head.charCodeAt(at + 2) << 8) | head.charCodeAt(at + 3)) >>> 0;
  return { width: u32(16), height: u32(20) };
}
