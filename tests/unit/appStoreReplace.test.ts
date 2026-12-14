// "Replace what is already there" against a fake App Store Connect: a batch
// that a set can't hold is turned down before anything is deleted, and a batch
// that fits replaces what was there. The fake answers window.fetch, which is
// the fetch the upload uses outside the desktop app.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import {
  planAppStoreUpload,
  uploadAppStoreScreenshots,
  uploadAppStoreScreenshotsForLocales,
} from '@/lib/publish/appStoreConnect';
import type { PublishImage, PublishVideo } from '@/lib/publish/types';

const EC = generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
const KEY = { issuerId: '6a5d4c3b-2a19-4f08-9e7d-6c5b4a392817', keyId: 'ABC1234567', privateKey: EC };
const API = 'https://api.appstoreconnect.apple.com';

const answer = (value: unknown, status = 200) => new Response(value === null ? null : JSON.stringify(value), { status });

/**
 * App Store Connect with one version: each language holds a full iPhone 6.9
 * and iPhone Duo screenshot set and a 6.9 and Duo preview set, one asset each.
 * Everything not a GET is written down.
 */
function fakeAppStore(languages: string[]) {
  const writes: string[] = [];
  const held = new Map<string, string[]>();
  const sets = new Map<string, Array<{ id: string; attributes: Record<string, string> }>>();
  for (const language of languages) {
    sets.set(`${language}/appScreenshotSets`, [
      { id: `${language}-shots-67`, attributes: { screenshotDisplayType: 'APP_IPHONE_67' } },
      { id: `${language}-shots-duo`, attributes: { screenshotDisplayType: 'APP_IPHONE_DUO' } },
    ]);
    sets.set(`${language}/appPreviewSets`, [
      { id: `${language}-clips-67`, attributes: { previewType: 'IPHONE_67' } },
      { id: `${language}-clips-duo`, attributes: { previewType: 'IPHONE_DUO' } },
    ]);
    for (const set of [...sets.get(`${language}/appScreenshotSets`)!, ...sets.get(`${language}/appPreviewSets`)!]) {
      held.set(set.id, [`${set.id}-old`]);
    }
  }
  let made = 0;
  const route = (method: string, url: string): Response => {
    if (method !== 'GET') writes.push(`${method} ${url.replace(API, '')}`);
    if (url.startsWith('https://upload.example/')) return answer(null);
    const path = new URL(url).pathname;
    let match = path.match(/^\/v1\/appStoreVersionLocalizations\/([^/]+)\/(appScreenshotSets|appPreviewSets)$/);
    if (match && method === 'GET') return answer({ data: sets.get(`${match[1]}/${match[2]}`) ?? [] });
    match = path.match(/^\/v1\/(?:appScreenshotSets|appPreviewSets)\/([^/]+)\/(?:appScreenshots|appPreviews)$/);
    if (match && method === 'GET') return answer({ data: (held.get(match[1]) ?? []).map((id) => ({ id, type: 'asset' })) });
    match = path.match(/^\/v1\/(appScreenshots|appPreviews)$/);
    if (match && method === 'POST') {
      made += 1;
      return answer({
        data: { id: `new-${made}`, type: match[1], attributes: { uploadOperations: [{ url: `https://upload.example/${made}`, method: 'PUT', offset: 0, length: 3 }] } },
      });
    }
    match = path.match(/^\/v1\/(appScreenshots|appPreviews)\/([^/]+)$/);
    if (match && method === 'DELETE') {
      for (const [set, ids] of held) held.set(set, ids.filter((id) => id !== match![2]));
      return answer(null, 204);
    }
    if (match && method === 'PATCH') return answer({ data: { id: match[2], type: match[1] } });
    if (match && method === 'GET') {
      const done = { state: 'COMPLETE' };
      return answer({ data: { id: match[2], type: match[1], attributes: { assetDeliveryState: done, videoDeliveryState: done } } });
    }
    if (/\/relationships\/(appScreenshots|appPreviews)$/.test(path) && method === 'PATCH') return answer(null, 204);
    throw new Error(`The fake App Store has no answer for ${method} ${url}`);
  };
  const root = globalThis as { window?: unknown };
  root.window = {
    fetch: async (input: string | URL, init: RequestInit = {}) => route(init.method ?? 'GET', String(input)),
  };
  return {
    writes,
    held,
    deletes: () => writes.filter((line) => line.startsWith('DELETE')),
    uploads: () => writes.filter((line) => /^POST \/v1\/(appScreenshots|appPreviews)$/.test(line)),
    done: () => {
      delete root.window;
    },
  };
}

const shots = (count: number, width = 1320, height = 2868): PublishImage[] =>
  Array.from({ length: count }, (_, i) => ({ artboardId: `shot-${i}`, fileName: `shot-${i}.png`, bytes: new Uint8Array([1, 2, 3]), width, height }));

const clips = (count: number, previewType = 'IPHONE_67', width = 886, height = 1920): PublishVideo[] =>
  Array.from({ length: count }, (_, i) => ({
    artboardId: `clip-${i}`,
    fileName: `clip-${i}.mp4`,
    bytes: new Uint8Array([1, 2, 3]),
    width,
    height,
    durationSeconds: 20,
    previewType,
  }));

/** Six outer and six inner Duo screenshots, which all go in the one Duo set. */
const duoShots = (): PublishImage[] => [...shots(6, 1398, 2034), ...shots(6, 2007, 2853)];

test('11 screenshots for one set are turned down before anything is deleted, with Replace on', async () => {
  const store = fakeAppStore(['loc-en']);
  try {
    await assert.rejects(
      uploadAppStoreScreenshots(KEY, { localizationId: 'loc-en', images: shots(11), replaceExisting: true, platform: 'IOS' }),
      /^StoreRejectedError: The App Store keeps at most 10 screenshots per size, and this language has 11 for iPhone with Dynamic Island \(large display\)\. Upload fewer\. Nothing in App Store Connect was changed\.$/
    );
    assert.deepEqual(store.writes, []);
    assert.deepEqual(store.held.get('loc-en-shots-67'), ['loc-en-shots-67-old']);
  } finally {
    store.done();
  }
});

test('six outer and six inner Duo screenshots count as one set of 12, and nothing is deleted', async () => {
  const store = fakeAppStore(['loc-en']);
  try {
    await assert.rejects(
      uploadAppStoreScreenshots(KEY, { localizationId: 'loc-en', images: duoShots(), replaceExisting: true, platform: 'IOS' }),
      /has 12 for iPhone Duo\. Upload fewer\./
    );
    assert.deepEqual(store.writes, []);
  } finally {
    store.done();
  }
});

test('4 App Previews for one set are turned down before anything is deleted, with Replace on', async () => {
  for (const [previewType, label] of [
    ['IPHONE_67', 'iPhone with Dynamic Island \\(large display\\)'],
    ['IPHONE_DUO', 'iPhone Duo'],
  ]) {
    const store = fakeAppStore(['loc-en']);
    try {
      await assert.rejects(
        uploadAppStoreScreenshots(KEY, { localizationId: 'loc-en', images: shots(2), videos: clips(4, previewType), replaceExisting: true, platform: 'IOS' }),
        new RegExp(`The App Store keeps at most 3 App Previews per size, and this language has 4 for ${label}\\. Upload fewer\\.`)
      );
      // The screenshots that would have fitted don't go either: the run is
      // refused whole, so the listing is never left half replaced.
      assert.deepEqual(store.writes, [], previewType);
    } finally {
      store.done();
    }
  }
});

test('10 screenshots and 3 App Previews replace what each set held', async () => {
  const store = fakeAppStore(['loc-en']);
  try {
    const result = await uploadAppStoreScreenshots(KEY, {
      localizationId: 'loc-en',
      images: shots(10),
      videos: clips(3),
      replaceExisting: true,
      platform: 'IOS',
    });
    assert.equal(result.uploaded, 13);
    assert.equal(result.uploadedVideos, 3);
    assert.deepEqual(store.deletes(), ['DELETE /v1/appScreenshots/loc-en-shots-67-old', 'DELETE /v1/appPreviews/loc-en-clips-67-old']);
    assert.equal(store.uploads().length, 13);
    // Each set lost its old asset before its first new one was reserved.
    const firstShot = store.writes.indexOf('POST /v1/appScreenshots');
    const firstClip = store.writes.indexOf('POST /v1/appPreviews');
    assert.ok(store.writes.indexOf('DELETE /v1/appScreenshots/loc-en-shots-67-old') < firstShot);
    assert.ok(store.writes.indexOf('DELETE /v1/appPreviews/loc-en-clips-67-old') < firstClip);
    assert.deepEqual(store.held.get('loc-en-shots-duo'), ['loc-en-shots-duo-old'], 'a set the run has nothing for is left alone');
  } finally {
    store.done();
  }
});

test('one language past a cap stops every language before anything is deleted', async () => {
  const store = fakeAppStore(['loc-en', 'loc-de']);
  try {
    const options = {
      sets: [
        { localizationId: 'loc-en', label: 'en-US', images: shots(10) },
        { localizationId: 'loc-de', label: 'de-DE', images: shots(3), videos: clips(4, 'IPHONE_DUO') },
      ],
      replaceExisting: true,
      platform: 'IOS',
    };
    assert.throws(() => planAppStoreUpload(options, []), /and de-DE has 4 for iPhone Duo\. Upload fewer\./);
    await assert.rejects(uploadAppStoreScreenshotsForLocales(KEY, options), /and de-DE has 4 for iPhone Duo\./);
    assert.deepEqual(store.writes, []);
  } finally {
    store.done();
  }
});

test('without Replace, a set already holding some is turned down, and nothing is deleted', async () => {
  const store = fakeAppStore(['loc-en']);
  try {
    // Ten fit an empty set, but this one holds one already.
    await assert.rejects(
      uploadAppStoreScreenshots(KEY, { localizationId: 'loc-en', images: shots(10), replaceExisting: false, platform: 'IOS' }),
      /This set already has 1 and you are adding 10\. Turn on "Replace what is already there" or upload fewer\./
    );
    assert.deepEqual(store.writes, []);

    const result = await uploadAppStoreScreenshots(KEY, {
      localizationId: 'loc-en',
      images: shots(1),
      videos: clips(3, 'IPHONE_DUO'),
      replaceExisting: false,
      platform: 'IOS',
    });
    assert.equal(result.uploaded, 1, 'the screenshot goes up');
    assert.equal(store.deletes().length, 0);
    assert.match(result.warnings.join('\n'), /The iPhone Duo set already has 1 and you are adding 3, so they were left out\./);
  } finally {
    store.done();
  }
});

/** One clip of `seconds`, at the 6.9-inch preview size. */
const clipOf = (name: string, seconds: number): PublishVideo => ({ ...clips(1)[0], artboardId: name, fileName: `${name}.mp4`, durationSeconds: seconds });

test("a language's own recording too short to go up stops a Replace run before anything is deleted, in the last language too", async () => {
  const store = fakeAppStore(['loc-en', 'loc-de']);
  try {
    // Both run 20 seconds in English. German's first recording runs 10, and
    // German comes last, so English would have been replaced already.
    const options = {
      sets: [
        { localizationId: 'loc-en', label: 'English', images: shots(2), videos: [clipOf('first', 20), clipOf('second', 20)] },
        { localizationId: 'loc-de', label: 'German', images: shots(2), videos: [clipOf('first', 10), clipOf('second', 20)] },
      ],
      replaceExisting: true,
      platform: 'IOS',
    };
    const refusal =
      /^StoreRejectedError: In German, first\.mp4 for the iPhone with Dynamic Island \(large display\) App Previews runs 10 seconds, and Apple takes App Previews between 15 and 30 seconds\. With Replace on, every file has to go up, since the old ones are deleted first\. Fix that file or turn off Replace\. Nothing in App Store Connect was changed\.$/;
    assert.throws(() => planAppStoreUpload(options, []), refusal);
    await assert.rejects(uploadAppStoreScreenshotsForLocales(KEY, options), refusal);
    assert.deepEqual(store.writes, []);
    assert.deepEqual(store.held.get('loc-en-clips-67'), ['loc-en-clips-67-old']);
    assert.deepEqual(store.held.get('loc-de-clips-67'), ['loc-de-clips-67-old']);
  } finally {
    store.done();
  }
});

test('a one-language Replace run stops for a recording too long, or a screenshot at a size no set takes', async () => {
  for (const [files, refusal] of [
    [{ images: shots(2), videos: [clipOf('long', 31)] }, /^StoreRejectedError: long\.mp4 for the iPhone with Dynamic Island \(large display\) App Previews runs 31 seconds/],
    [{ images: [...shots(2), ...shots(1, 1000, 1000).map((image) => ({ ...image, fileName: 'square.png' }))] }, /^StoreRejectedError: square\.png is 1000x1000, which the App Store does not accept\. With Replace on/],
  ] as Array<[{ images: PublishImage[]; videos?: PublishVideo[] }, RegExp]>) {
    const store = fakeAppStore(['loc-en']);
    try {
      await assert.rejects(uploadAppStoreScreenshots(KEY, { localizationId: 'loc-en', ...files, replaceExisting: true, platform: 'IOS' }), refusal);
      assert.deepEqual(store.writes, []);
    } finally {
      store.done();
    }
  }
});

test('without Replace, a recording too short to go up is left out with a warning and the rest are added', async () => {
  const store = fakeAppStore(['loc-de']);
  try {
    const result = await uploadAppStoreScreenshotsForLocales(KEY, {
      sets: [{ localizationId: 'loc-de', label: 'German', images: shots(2), videos: [clipOf('first', 10), clipOf('second', 20)] }],
      replaceExisting: false,
      platform: 'IOS',
    });
    assert.deepEqual(store.deletes(), []);
    assert.equal(result.uploadedVideos, 1);
    assert.equal(result.uploaded, 3);
    assert.ok(result.warnings.some((warning) => warning.startsWith('first.mp4 runs 10 seconds.')), result.warnings.join('\n'));
  } finally {
    store.done();
  }
});
