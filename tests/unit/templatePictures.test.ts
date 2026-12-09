// Template pictures come from the web (src/lib/templatePictures.ts): which
// addresses count as one, and which a saved project names, so the desktop app
// downloads exactly those after an update.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MissingPicturesError, collectTemplatePictures, prefetchTemplatePictures, templatePicturePath } from '@/lib/templatePictures';

const PAGE = 'tauri://localhost/';

test('an address counts as a template picture by its path on this page, whatever the query', () => {
  assert.equal(templatePicturePath('/data/projects/amoura-dating-screen-1.png', PAGE), '/data/projects/amoura-dating-screen-1.png');
  assert.equal(templatePicturePath('tauri://localhost/data/projects/previews/kinloom-family.png', PAGE), '/data/projects/previews/kinloom-family.png');
  assert.equal(templatePicturePath('/data/projects/a.png?picture-retry=123', PAGE), '/data/projects/a.png');
  assert.equal(templatePicturePath('/data/projects/app-screens/a%20b.PNG', PAGE), '/data/projects/app-screens/a b.PNG');
  assert.equal(templatePicturePath('data/projects/a.png', 'http://localhost:9002/editor/'), null, 'relative to another folder');
  assert.equal(templatePicturePath('https://editor.openscrgen.app/data/projects/a.png', PAGE), null, 'another site');
  assert.equal(templatePicturePath('data:image/png;base64,AAAA', PAGE), null);
  assert.equal(templatePicturePath('blob:tauri://localhost/6f1c', PAGE), null);
  assert.equal(templatePicturePath('/data/projects/amoura-dating.json', PAGE), null);
  assert.equal(templatePicturePath('/elements/images/objects/coin.png', PAGE), '/elements/images/objects/coin.png', 'the image library comes from the web too');
  assert.equal(templatePicturePath('/elements/images/badges/app-store.svg', PAGE), null, 'an SVG badge is carried');
  assert.equal(templatePicturePath('/elements/image-thumbs/objects/coin.png', PAGE), null, 'the Images tab thumbnails are carried');
  assert.equal(templatePicturePath('', PAGE), null);
});

test('a saved project names its template and library pictures, once each, and nothing else', () => {
  const project = {
    id: 'p1',
    name: 'Amoura Dating Copy',
    artboards: [
      {
        elements: [
          { type: 'device', screenshot: '/data/projects/amoura-dating-screen-1.png' },
          { type: 'image', src: '/data/projects/amoura-dating-as265366403.png', caption: 'see /data/projects/x.png' },
          { type: 'image', src: 'data:image/png;base64,iVBORw0KGgo=' },
          { type: 'image', src: '/elements/images/objects/coin.png' },
          { type: 'image', src: '/elements/images/badges/app-store.svg' },
          { type: 'device', screenshot: '/data/projects/amoura-dating-screen-1.png' },
          { type: 'text', text: '/data/projects/notes.json' },
          { type: 'image', src: '/data/projects/a.png?x=1' },
        ],
      },
    ],
    thumbnail: '/data/projects/previews/amoura-dating.png',
  };
  const paths = new Set<string>();
  collectTemplatePictures(project, paths);
  assert.deepEqual([...paths].sort(), [
    '/data/projects/amoura-dating-as265366403.png',
    '/data/projects/amoura-dating-screen-1.png',
    '/data/projects/previews/amoura-dating.png',
    '/elements/images/objects/coin.png',
  ]);
});

test('a capture that refuses says what to do, in plain words', () => {
  const error = new MissingPicturesError(['/data/projects/a.png']);
  assert.ok(error instanceof Error);
  assert.deepEqual(error.paths, ['/data/projects/a.png']);
  assert.match(error.message, /internet connection/);
  assert.ok(!/[\u{2013}\u{2014}]/u.test(error.message), 'no dashes');
  assert.ok(!/console/i.test(error.message));
});

test('startup prefetch finishes each picture response before asking for another', async (t) => {
  const events: string[] = [];
  t.mock.method(globalThis, 'fetch', async (url: string) => {
    events.push(`fetch ${url}`);
    return {
      arrayBuffer: async () => {
        await Promise.resolve();
        events.push(`read ${url}`);
      },
      body: { cancel: () => events.push(`cancel ${url}`) },
    };
  });
  const pictures = ['/data/projects/a.png', '/data/projects/b.png'];
  await prefetchTemplatePictures(pictures, 1);
  assert.deepEqual(events, pictures.flatMap((url) => [`fetch ${url}`, `read ${url}`]));
});
