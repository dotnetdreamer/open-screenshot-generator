// A one-off CLI command's remove_background (cli/src/driver/cutoutWait.ts):
// the tool starts the model's download and answers at once, and the command's
// browser closes when it returns, the download with it. So when the tool says
// its model is downloading, the command waits for the download and asks once
// more, instead of saying "call again" forever. Any other answer is the answer.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { callWaitingForModel, MAX_DOWNLOADS, type CutoutModelState } from '../../cli/src/driver/cutoutWait';
import { DOWNLOAD_SILENT, DOWNLOAD_STARTED, stillDownloading } from '@/lib/cutout/agentWords';

const DOWNLOADING = `remove_background: ${DOWNLOAD_STARTED}`;
const DECODE = "remove_background: That file isn't a photo the app can open. Use a PNG, JPG, WebP or HEIC file";

/** The page's model states in turn, the last one kept, and how many times it was asked. */
function states(...list: Array<CutoutModelState | undefined>) {
  const read = async () => list[Math.min(read.asked++, list.length - 1)];
  read.asked = 0;
  return read;
}

const options = (progress: number[][] = []) => ({
  limitMs: 5_000,
  pollMs: 1,
  onProgress: (received: number, total: number) => progress.push([received, total]),
  failed: (reason: string) => new Error(`remove_background: ${reason}`),
});

test('a call that started the download waits for it, shows how far it got, then cuts', async () => {
  const calls: string[] = [];
  const progress: number[][] = [];
  const cut = await callWaitingForModel(
    async () => {
      calls.push('remove_background');
      if (calls.length === 1) throw new Error(DOWNLOADING);
      return { engine: 'model' };
    },
    states(
      { phase: 'downloading', received: 0, total: 98_484_532 },
      { phase: 'downloading', received: 40_000_000, total: 98_484_532 },
      { phase: 'downloading', received: 40_000_000, total: 98_484_532 },
      { phase: 'ready', received: 98_484_532, total: 98_484_532 }
    ),
    options(progress)
  );
  assert.deepEqual(cut, { engine: 'model' });
  assert.equal(calls.length, 2);
  assert.deepEqual(progress, [[0, 98_484_532], [40_000_000, 98_484_532]], 'each new count once');
});

test('"still downloading" is waited out the same way', async () => {
  let calls = 0;
  const cut = await callWaitingForModel(
    async () => {
      calls += 1;
      if (calls === 1) throw new Error(`remove_background: ${stillDownloading('38 MB', '94 MB')}`);
      return 'cut';
    },
    states({ phase: 'downloading', received: 40_000_000, total: 98_484_532 }, { phase: 'ready', received: 0, total: 0 }),
    options()
  );
  assert.equal(cut, 'cut');
  assert.equal(calls, 2);
});

test('a download done by the first look: the call is made again at once', async () => {
  let calls = 0;
  const cut = await callWaitingForModel(
    async () => {
      calls += 1;
      if (calls === 1) throw new Error(DOWNLOADING);
      return 'cut';
    },
    states({ phase: 'ready', received: 0, total: 0 }),
    options()
  );
  assert.equal(cut, 'cut');
  assert.equal(calls, 2);
});

test('an answer that is not about the download is the answer, at once, even while a download runs', async () => {
  let calls = 0;
  const read = states({ phase: 'downloading', received: 10, total: 98_484_532 });
  await assert.rejects(
    callWaitingForModel(async () => {
      calls += 1;
      throw new Error(DECODE);
    }, read, options()),
    (error: Error) => error.message === DECODE
  );
  assert.equal(calls, 1);
  assert.equal(read.asked, 0, 'the page was not asked');
});

test('a download that ends without the model gives its own reason, with no second call', async () => {
  let calls = 0;
  const offline = 'The download stopped. Check your internet connection and try again';
  await assert.rejects(
    callWaitingForModel(async () => {
      calls += 1;
      throw new Error(DOWNLOADING);
    }, states({ phase: 'downloading', received: 10, total: 98_484_532 }, { phase: 'failed', received: 0, total: 98_484_532, error: offline }), options()),
    (error: Error) => error.message === `remove_background: ${offline}`
  );
  assert.equal(calls, 1);
});

test('it stops waiting at its limit, with the first answer', async () => {
  let calls = 0;
  const started = Date.now();
  await assert.rejects(
    callWaitingForModel(async () => {
      calls += 1;
      throw new Error(DOWNLOADING);
    }, states({ phase: 'downloading', received: 10, total: 98_484_532 }), { ...options(), limitMs: 50, pollMs: 5 }),
    (error: Error) => error.message === DOWNLOADING
  );
  assert.equal(calls, 1);
  assert.ok(Date.now() - started < 2_000);
});

test('a call that works the first time is the answer', async () => {
  const read = states({ phase: 'ready', received: 0, total: 0 });
  const cut = await callWaitingForModel(async () => 'cut', read, options());
  assert.equal(cut, 'cut');
  assert.equal(read.asked, 0, 'the page was not asked');
});

test('a second download, the CPU model after a GPU that would not load the GPU model, is waited for too', async () => {
  const calls: string[] = [];
  const progress: number[][] = [];
  const cut = await callWaitingForModel(
    async () => {
      calls.push('remove_background');
      // The GPU model downloaded, the GPU wouldn't load it, and the CPU model's download started.
      if (calls.length <= 2) throw new Error(DOWNLOADING);
      return { engine: 'model' };
    },
    states(
      { phase: 'downloading', received: 60_000_000, total: 123_224_205 },
      { phase: 'ready', received: 0, total: 0 },
      { phase: 'downloading', received: 20_000_000, total: 98_484_532 },
      { phase: 'ready', received: 0, total: 0 }
    ),
    options(progress)
  );
  assert.deepEqual(cut, { engine: 'model' });
  assert.equal(calls.length, 3);
  assert.deepEqual(progress, [[60_000_000, 123_224_205], [20_000_000, 98_484_532]], 'both downloads shown');
});

test('a download with nothing yet after 15 seconds is waited for the same way', async () => {
  let calls = 0;
  const cut = await callWaitingForModel(
    async () => {
      calls += 1;
      if (calls === 1) throw new Error(`remove_background: ${DOWNLOAD_SILENT}`);
      return 'cut';
    },
    states({ phase: 'downloading', received: 0, total: 98_484_532 }, { phase: 'ready', received: 0, total: 0 }),
    options()
  );
  assert.equal(cut, 'cut');
  assert.equal(calls, 2);
});

test(`it waits for ${MAX_DOWNLOADS} downloads at most, then gives the answer it had`, async () => {
  let calls = 0;
  await assert.rejects(
    callWaitingForModel(async () => {
      calls += 1;
      // A wait without an end would go on calling: stopped here, it fails.
      if (calls > 10) throw new Error('called again and again');
      throw new Error(DOWNLOADING);
    }, states({ phase: 'ready', received: 0, total: 0 }), options()),
    (error: Error) => error.message === DOWNLOADING
  );
  assert.equal(calls, MAX_DOWNLOADS + 1);
});

test('one time limit covers every download', async () => {
  let calls = 0;
  const started = Date.now();
  // The first download takes 300 ms of the 400; the second never ends.
  const readModel = async (): Promise<CutoutModelState> =>
    calls === 1 && Date.now() - started >= 300
      ? { phase: 'ready', received: 0, total: 0 }
      : { phase: 'downloading', received: 10, total: 98_484_532 };
  await assert.rejects(
    callWaitingForModel(async () => {
      calls += 1;
      throw new Error(DOWNLOADING);
    }, readModel, { ...options(), limitMs: 400, pollMs: 5 }),
    (error: Error) => error.message === DOWNLOADING
  );
  assert.equal(calls, 2);
  const took = Date.now() - started;
  assert.ok(took < 600, `${took} ms: the second wait had a limit of its own`);
});
