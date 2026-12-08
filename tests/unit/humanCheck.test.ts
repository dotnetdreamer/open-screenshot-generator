// The human check's solver (src/lib/discover/humanCheck.ts): its SHA-256 held
// to node's own, the search across salt lengths and digit counts, a challenge
// shaped like the box's, stopping, and reading a challenge from a 428 body.
//
// The box's side (pb-hooks/lib/humanCheck.js) was tested against PocketBase.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';

const check = await import('@/lib/discover/humanCheck');

const sha = (text: string | Uint8Array) => createHash('sha256').update(text).digest('hex');
const bytes = (text: string) => new TextEncoder().encode(text);

function challengeFor(salt: string, number: number, maxNumber: number) {
  return {
    algorithm: 'SHA-256' as const,
    challenge: sha(salt + String(number)),
    salt,
    maxNumber,
    signature: 'f'.repeat(64),
    checkbox: false,
  };
}

test('the SHA-256 here matches node for every length up to three blocks', () => {
  for (let length = 0; length <= 200; length++) {
    const input = randomBytes(length);
    assert.equal(check.sha256Hex(new Uint8Array(input)), sha(input), `length ${length}`);
  }
});

test('the search finds the number after salts of every length a block can end on', () => {
  // Each remainder 0 to 63, and a few past one and two blocks, so the digits
  // land in every word and the tail spills into a second block.
  for (let length = 0; length <= 140; length++) {
    const salt = 's'.repeat(length);
    for (const number of [0, 7, 9, 10, 99, 100, 1234]) {
      const target = sha(salt + String(number));
      assert.equal(check.searchRange(bytes(salt), target, 0, 1300), number, `salt ${length}, number ${number}`);
    }
  }
});

test('the search counts across a change in digits from any start', () => {
  const salt = 'x'.repeat(59);
  for (const number of [9, 10, 11, 99, 100, 101, 999, 1000, 9999, 10000, 99999, 100000]) {
    const target = sha(salt + String(number));
    assert.equal(check.searchRange(bytes(salt), target, Math.max(0, number - 5), number + 5), number);
    assert.equal(check.searchRange(bytes(salt), target, number, number), number, 'a range of one');
    assert.equal(check.searchRange(bytes(salt), target, Math.max(0, number - 3), number), number, 'the last number in range');
    assert.equal(check.searchRange(bytes(salt), target, number + 1, number + 50), -1, 'past the number');
  }
});

test("a challenge shaped like the box's is solved with the exact number, and progress ends at 1", async () => {
  // <24 hex>.<door>.<32 hex address tag>.<expiry>.<work>. as lib/humanCheck.js issues it.
  const work = 50_000;
  const salt = `${'a1'.repeat(12)}.send.${'0f'.repeat(16)}.${Math.floor(Date.now() / 1000) + 600}.${work}.`;
  const number = 31_337;
  const shares: number[] = [];
  const proof = await check.solveHumanCheck(challengeFor(salt, number, work), { onProgress: (share) => shares.push(share) });
  assert.deepEqual(proof, {
    algorithm: 'SHA-256',
    challenge: sha(salt + '31337'),
    salt,
    number,
    signature: 'f'.repeat(64),
  });
  assert.equal(shares.at(-1), 1);
  for (let i = 1; i < shares.length; i++) assert.ok(shares[i] >= shares[i - 1], 'progress only grows');
});

test('the salt ends in a dot, so no digit can move between the salt and the number', async () => {
  // Without the dot, salt "...5" and 123 hash like salt "...51" and 23.
  const salt = `${'b2'.repeat(12)}.code.${'1e'.repeat(16)}.1800000000.2000.`;
  const proof = await check.solveHumanCheck(challengeFor(salt, 123, 2000));
  assert.equal(proof.number, 123);
  assert.equal(sha(proof.salt + String(proof.number)), proof.challenge);
});

test('the largest number the challenge allows is found', async () => {
  const proof = await check.solveHumanCheck(challengeFor('edge.', 5000, 5000));
  assert.equal(proof.number, 5000);
});

test('a number past the largest the challenge allows is not found', async () => {
  await assert.rejects(check.solveHumanCheck(challengeFor('salt.', 5001, 5000)), /No number solves that check/);
});

test('stopping the search rejects it as an abort, and a signal stopped before it starts never begins', async () => {
  const controller = new AbortController();
  const big = challengeFor('slow.', 9_999_000, 10_000_000);
  let heard = 0;
  const running = check.solveHumanCheck(big, {
    signal: controller.signal,
    onProgress: () => {
      heard += 1;
      controller.abort();
    },
  });
  await assert.rejects(running, (error: unknown) => check.isAbortError(error));
  assert.equal(heard, 1, 'one stretch ran, then it stopped');

  const stopped = new AbortController();
  stopped.abort();
  let ran = false;
  await assert.rejects(
    check.solveHumanCheck(big, { signal: stopped.signal, onProgress: () => (ran = true) }),
    (error: unknown) => check.isAbortError(error)
  );
  assert.equal(ran, false);
});

test('the page gets turns while a long search runs', async () => {
  let turns = 0;
  const ticker = setInterval(() => (turns += 1), 1);
  try {
    await check.solveHumanCheck(challengeFor('turns.', 1_400_000, 1_500_000));
  } finally {
    clearInterval(ticker);
  }
  assert.ok(turns >= 2, `timers ran ${turns} times during the search`);
});

test('a challenge from a 428 body is read only when every part is right', () => {
  const good = {
    algorithm: 'SHA-256',
    challenge: 'a'.repeat(64),
    salt: 'abc.',
    maxNumber: 1000,
    signature: 'b'.repeat(64),
    checkbox: true,
  };
  assert.deepEqual(check.readChallenge(good), good);
  assert.equal(check.readChallenge({ ...good, checkbox: 'yes' })?.checkbox, false);
  assert.equal(check.readChallenge({ ...good, checkbox: undefined })?.checkbox, false);

  const bad: Array<[string, unknown]> = [
    ['nothing', null],
    ['a string', 'challenge'],
    ['another algorithm', { ...good, algorithm: 'SHA-512' }],
    ['short hex', { ...good, challenge: 'a'.repeat(63) }],
    ['upper case hex', { ...good, challenge: 'A'.repeat(64) }],
    ['no salt', { ...good, salt: '' }],
    ['a huge salt', { ...good, salt: 's'.repeat(513) }],
    ['no signature', { ...good, signature: '' }],
    ['no work', { ...good, maxNumber: 0 }],
    ['a fraction', { ...good, maxNumber: 10.5 }],
    ['work as text', { ...good, maxNumber: '1000' }],
    ['more work than the box ever asks', { ...good, maxNumber: check.MAX_WORK + 1 }],
  ];
  for (const [label, value] of bad) assert.equal(check.readChallenge(value), null, label);
});
