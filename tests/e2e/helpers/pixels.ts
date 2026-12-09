import type { Locator, Page } from '@playwright/test';

/** RGBA at each point of a PNG, read back by the page. */
export function pixels(page: Page, png: Buffer, points: Array<[number, number]>): Promise<number[][]> {
  return page.evaluate(
    async ({ base64, points }) => {
      const picture = new Image();
      picture.src = `data:image/png;base64,${base64}`;
      await picture.decode();
      const canvas = document.createElement('canvas');
      canvas.width = picture.naturalWidth;
      canvas.height = picture.naturalHeight;
      const context = canvas.getContext('2d')!;
      context.drawImage(picture, 0, 0);
      return points.map(([x, y]) => Array.from(context.getImageData(x, y, 1, 1).data));
    },
    { base64: png.toString('base64'), points }
  );
}

/** The RGB on screen at a point of an element, given as shares of its width and height. */
export async function shownAt(page: Page, element: Locator, x: number, y: number): Promise<number[]> {
  const png = await element.screenshot();
  const width = png.readUInt32BE(16);
  const height = png.readUInt32BE(20);
  const [rgba] = await pixels(page, png, [[Math.min(width - 1, Math.floor(width * x)), Math.min(height - 1, Math.floor(height * y))]]);
  return rgba.slice(0, 3);
}
