// A picture given as a path on this site ("/data/...") is measured where the
// site serves it. On a sub-path deploy that is under the sub-path, the way the
// frame draws it, so the design tools and the template fill read the picture's
// own size instead of missing at the domain root and storing none.
//
// The page's Image is stood in for here, since these tests run in node. The
// real check is a build made with NEXT_PUBLIC_BASE_PATH set, served under
// that path only.
import './helpers/subPathDeploy';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pictureSize } from '@/lib/mcp/assetStore';

const asked: string[] = [];

/** Loads only what a sub-path deploy serves: its pictures under /artboard-studio. */
class SubPathImage {
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  naturalWidth = 0;
  naturalHeight = 0;
  set src(value: string) {
    asked.push(value);
    setTimeout(() => {
      if (value === '/artboard-studio/data/projects/screen.png' || value.startsWith('data:') || value.startsWith('https:')) {
        this.naturalWidth = 1269;
        this.naturalHeight = 2565;
        this.onload?.();
      } else {
        this.onerror?.();
      }
    }, 0);
  }
}
(globalThis as unknown as { Image: unknown }).Image = SubPathImage;

test('a path on the site is measured under the deploy sub-path', async () => {
  asked.length = 0;
  assert.deepEqual(await pictureSize('/data/projects/screen.png'), { width: 1269, height: 2565 });
  assert.deepEqual(asked, ['/artboard-studio/data/projects/screen.png']);
});

test('a path already under the sub-path, a data URL and a link are asked for as given', async () => {
  asked.length = 0;
  const data = 'data:image/png;base64,iVBORw0KGgo=';
  assert.deepEqual(await pictureSize('/artboard-studio/data/projects/screen.png'), { width: 1269, height: 2565 });
  assert.deepEqual(await pictureSize(data), { width: 1269, height: 2565 });
  assert.deepEqual(await pictureSize('https://example.com/screen.png'), { width: 1269, height: 2565 });
  assert.deepEqual(asked, ['/artboard-studio/data/projects/screen.png', data, 'https://example.com/screen.png']);
});
