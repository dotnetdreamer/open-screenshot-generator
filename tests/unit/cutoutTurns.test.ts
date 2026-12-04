// The line of cuts (src/lib/cutout/turns.ts): one at a time, in order, and a
// cut waiting for the model's download steps out of line, so an agent's call
// behind a photo the panel waits to cut gets its answer.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { lineOfTurns } from '@/lib/cutout/turns';

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** `run`, or a failure when it hasn't settled in two seconds: a line that stops fails, never hangs. */
async function within<T>(run: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const stopped = new Promise<never>((_, reject) => (timer = setTimeout(() => reject(new Error('the line stopped')), 2_000)));
  try {
    return await Promise.race([run, stopped]);
  } finally {
    clearTimeout(timer);
  }
}

test('one job at a time, in the order they came', async () => {
  const inTurn = lineOfTurns();
  const log: string[] = [];
  const job = (name: string, ms: number) =>
    inTurn(async () => {
      log.push(`${name} in`);
      await sleep(ms);
      log.push(`${name} out`);
      return name;
    });
  assert.deepEqual(await within(Promise.all([job('a', 20), job('b', 5), job('c', 1)])), ['a', 'b', 'c']);
  assert.deepEqual(log, ['a in', 'a out', 'b in', 'b out', 'c in', 'c out']);
});

test('a cut waiting for the download lets the next one through, and takes its turn again after it', async () => {
  const inTurn = lineOfTurns();
  const log: string[] = [];
  let finishDownload!: () => void;
  const download = new Promise<void>((resolve) => (finishDownload = resolve));
  const panel = inTurn(async (turn) => {
    log.push('panel in');
    await turn.stepOut(download);
    log.push('panel back');
    await sleep(5);
    log.push('panel out');
  });
  const agent = inTurn(async () => {
    log.push('agent in');
    await sleep(10);
    // The download ends while the agent's cut still runs: the panel waits for it.
    finishDownload();
    await sleep(10);
    log.push('agent out');
  });
  await within(Promise.all([panel, agent]));
  assert.deepEqual(log, ['panel in', 'agent in', 'agent out', 'panel back', 'panel out']);
});

test('a failed wait takes the turn back before the job goes on, and a failed job lets the next one go', async () => {
  const inTurn = lineOfTurns();
  const log: string[] = [];
  const failing = inTurn(async (turn) => {
    log.push('a in');
    await turn.stepOut(Promise.reject(new Error('offline'))).catch(() => log.push('a back after its failed wait'));
    throw new Error('a failed');
  });
  const next = inTurn(async () => {
    log.push('b in');
    await sleep(5);
    log.push('b out');
  });
  const last = inTurn(async () => log.push('c in'));
  await assert.rejects(within(failing), /a failed/);
  await within(Promise.all([next, last]));
  assert.deepEqual(log, ['a in', 'b in', 'b out', 'a back after its failed wait', 'c in']);
});

test('a job that ends while out of line gives the turn back once its wait is over', async () => {
  const inTurn = lineOfTurns();
  let release!: () => void;
  const slow = new Promise<void>((resolve) => (release = resolve));
  await inTurn(async (turn) => {
    void turn.stepOut(slow);
  });
  release();
  // Asked for after its wait is over and it has come back into line.
  await sleep(10);
  assert.equal(await within(inTurn(async () => 'the next job ran')), 'the next job ran');
});

test('jobs back from out of line together go in the order they came, before the ones that came after them', async () => {
  const inTurn = lineOfTurns();
  const log: string[] = [];
  let finishDownload!: () => void;
  const download = new Promise<void>((resolve) => (finishDownload = resolve));
  const waiter = (name: string) =>
    inTurn(async (turn) => {
      log.push(`${name} in`);
      await turn.stepOut(download);
      log.push(`${name} back`);
      await sleep(1);
    });
  const cuts = [waiter('a'), waiter('b'), waiter('c'), waiter('d')];
  // Every one of them out of line, waiting on the one download.
  await sleep(10);
  finishDownload();
  // Back in line, a with the turn: a job that comes now goes after them.
  await new Promise<void>((resolve) => setImmediate(resolve));
  const later = inTurn(async () => {
    log.push('later in');
  });
  await within(Promise.all([...cuts, later]));
  assert.deepEqual(log, ['a in', 'b in', 'c in', 'd in', 'a back', 'b back', 'c back', 'd back', 'later in']);
});
