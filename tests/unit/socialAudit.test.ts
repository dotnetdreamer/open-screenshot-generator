// Social: the findings of the outside audit of 2026-11-29, each as a rule
// that must hold. An answer that stalls or breaks after its headers can't
// hold the sender or lead to a second post; an error nobody explained after
// the post may be up is "unsure"; a post refused or allowed on what was
// saved, not on what the form says; a picture checked with each network's
// own crop, as the sender sends it; a network with neither words nor its own
// picture stopped; TikTok kept to videos; tries of a paused or ended series
// stopped; a one-off post dealt with however late; and every due plug check
// answered by one look.

import { mock, test } from 'node:test';
import assert from 'node:assert/strict';
import { SocialSendError, answerWait, sendRequest, type ConnectorContext } from '@/lib/social/connectors/types';
import { lookFrom, plainError, runStopped } from '@/lib/social/sender';
import { plugChecksDue, refusalToSave } from '@/lib/social/schedule';
import { checkAgainBlocker, takesPost, validatePost, type MediaInfo } from '@/lib/social/validate';
import type { RepeatRule, SocialAccount, SocialPost } from '@/lib/social/types';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
// A whole minute: a series runs on whole minutes of the wall clock.
const NOW = Date.UTC(2030, 2, 18, 12, 0);

function post(extra: Partial<SocialPost> = {}): SocialPost {
  return {
    id: 'p',
    workspaceId: 'w',
    state: 'scheduled',
    at: NOW + HOUR,
    timeZone: 'UTC',
    timing: 'set',
    kind: 'post',
    accountIds: [],
    caption: 'Hello',
    media: [],
    networks: {},
    followUps: [],
    repeat: null,
    createdAt: 0,
    updatedAt: 0,
    ...extra,
  };
}

function account(network: SocialAccount['network']): SocialAccount {
  return { id: `${network}-1`, workspaceId: 'w', network, remoteId: '1', handle: 'me', name: 'Me', details: {}, status: 'ok', connectedAt: 0 };
}

const media = new Map<string, MediaInfo>([
  ['tall', { id: 'tall', name: 'tall.png', kind: 'image', type: 'image/png', size: 100_000, width: 1290, height: 2796 }],
  ['square', { id: 'square', name: 'square.jpg', kind: 'image', type: 'image/jpeg', size: 100_000, width: 1000, height: 1000 }],
]);

const context = (accounts: SocialAccount[]) => ({ accounts, media, now: NOW, desktop: true, publicMedia: true, scheduling: true });

async function sendError(work: Promise<unknown>): Promise<SocialSendError> {
  try {
    await work;
  } catch (error) {
    assert.ok(error instanceof SocialSendError, `a SocialSendError, not ${String(error)}`);
    return error;
  }
  assert.fail('it should have thrown');
}

/** A fetch whose answer is a 200 with the given body stream. */
function answering(body: ReadableStream<Uint8Array>, seen: { created: number }): ConnectorContext {
  return {
    fetch: (async () => new Response(body, { status: 200, headers: { 'content-type': 'application/json' } })) as unknown as typeof fetch,
    saveSecrets: async () => {},
    createSending: () => {
      seen.created += 1;
    },
  };
}

test('the call that makes the post goes only once the time it went is written down, and Stop while that is written sends nothing', async () => {
  const order: string[] = [];
  let release = () => {};
  const ctx = (signal?: AbortSignal): ConnectorContext => ({
    fetch: (async () => {
      order.push('call');
      return new Response('{}', { status: 200 });
    }) as unknown as typeof fetch,
    saveSecrets: async () => {},
    signal,
    createSending: async () => {
      order.push('writing');
      await new Promise<void>((resolve) => (release = resolve));
      order.push('written');
    },
  });
  const tick = () => new Promise<void>((resolve) => setImmediate(resolve));
  const sending = sendRequest(ctx(), 'Bluesky', 'https://pds.example/xrpc/com.atproto.repo.createRecord', { method: 'POST' }, { unsureOnTimeout: true });
  for (let i = 0; i < 5; i += 1) await tick();
  assert.deepEqual(order, ['writing'], 'nothing goes while the time is being written');
  release();
  assert.equal((await sending).status, 200);
  assert.deepEqual(order, ['writing', 'written', 'call']);
  // Stop pressed while the time is written: the call never goes.
  order.length = 0;
  const stop = new AbortController();
  const stopped = sendRequest(ctx(stop.signal), 'Bluesky', 'https://pds.example/xrpc/com.atproto.repo.createRecord', { method: 'POST' }, { unsureOnTimeout: true });
  for (let i = 0; i < 5; i += 1) await tick();
  stop.abort();
  release();
  assert.equal((await sendError(stopped)).message, 'Stopped');
  assert.deepEqual(order, ['writing', 'written']);
});

test('an answer cut off after its headers is unsure for the call that makes the post, and tried again for any other', async () => {
  const quiet = console.error;
  console.error = () => {};
  try {
    const cut = () =>
      new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(new TextEncoder().encode('{"uri":"at://did:plc:x/app.bsky.feed.post/'));
          controller.error(new TypeError('network connection was lost'));
        },
      });
    const seen = { created: 0 };
    const posting = await sendError(sendRequest(answering(cut(), seen), 'Bluesky', 'https://pds.example/xrpc/com.atproto.repo.createRecord', { method: 'POST' }, { unsureOnTimeout: true }));
    assert.equal(posting.unsure, true);
    assert.equal(posting.retry, false);
    assert.equal(posting.message, "Bluesky's answer was cut off while posting");
    assert.equal(seen.created, 1, 'the sender is told the post may be up');
    const reading = await sendError(sendRequest(answering(cut(), seen), 'Bluesky', 'https://pds.example/xrpc/app.bsky.feed.getPosts', {}));
    assert.equal(reading.retry, true);
    assert.equal(seen.created, 1, 'a read never counts as making the post');
  } finally {
    console.error = quiet;
  }
});

test('an answer that stalls after its headers gives up at the same time limit, body included', async () => {
  const quiet = console.error;
  console.error = () => {};
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    const stalled = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode('{"uri":'));
      },
    });
    let settled = false;
    const posting = sendError(sendRequest(answering(stalled, { created: 0 }), 'Bluesky', 'https://pds.example/xrpc/com.atproto.repo.createRecord', { method: 'POST' }, { unsureOnTimeout: true })).finally(() => {
      settled = true;
    });
    mock.timers.tick(answerWait({}) - 1);
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(settled, false);
    mock.timers.tick(1);
    const error = await posting;
    assert.equal(error.unsure, true);
    assert.equal(error.message, "Bluesky didn't answer in time while posting");
  } finally {
    mock.timers.reset();
    console.error = quiet;
  }
});

test('an error nobody explained is unsure once the post may be up, and a try again before that', () => {
  const quiet = console.error;
  console.error = () => {};
  try {
    const before = plainError(new TypeError("Cannot read properties of null (reading 'uri')"), 'bluesky');
    assert.equal(before.retry, true);
    assert.equal(before.unsure, false);
    const after = plainError(new TypeError("Cannot read properties of null (reading 'uri')"), 'bluesky', true);
    assert.equal(after.unsure, true);
    assert.equal(after.retry, false);
    assert.equal(after.message, "Bluesky gave an answer the app couldn't read, so the post may be there");
    // A connector's own explained error keeps its meaning either way.
    const refused = new SocialSendError('Bluesky turned the post down');
    assert.equal(plainError(refused, 'bluesky', true), refused);
  } finally {
    console.error = quiet;
  }
});

test('a post is refused or allowed on what was saved, and never takes media from another workspace', () => {
  const sent = [{ status: 'posted' }];
  // A one-off that went out stays put, even when the form now has Repeat ticked.
  assert.match(refusalToSave({ repeat: null }, sent, [], 'w') ?? '', /already went out/);
  assert.match(refusalToSave({ repeat: null }, [{ status: 'unsure' }], [], 'w') ?? '', /already went out/);
  // Only failed sends: it can be fixed and saved. A series can always change. A new post has nothing sent.
  assert.equal(refusalToSave({ repeat: null }, [{ status: 'failed' }], [], 'w'), null);
  assert.equal(refusalToSave({ repeat: { every: 'day', interval: 1, paused: false, skipped: [] } }, sent, [], 'w'), null);
  assert.equal(refusalToSave(undefined, [], [], 'w'), null);
  // Media of another workspace is refused; a file that is gone is left to the sender.
  assert.match(refusalToSave(undefined, [], ['w', 'other'], 'w') ?? '', /another workspace/);
  assert.equal(refusalToSave(undefined, [], ['w', undefined], 'w'), null);
});

test("a picture is checked with each network's own crop, exactly as the sender sends it", () => {
  const instagram = [account('instagram')];
  // A tall screenshot cropped square for Instagram passes; the same screenshot uncropped doesn't.
  const cropped = post({ networks: { instagram: { media: [{ mediaId: 'tall', edit: { rotate: 0, flipX: false, flipY: false, crop: { x: 0, y: 0.25, width: 1, height: 1290 / 2796 } } }] } } });
  assert.ok(!validatePost(cropped, context(instagram)).some((issue) => issue.code === 'aspect'));
  assert.ok(validatePost(post({ media: [{ mediaId: 'tall' }] }), context(instagram)).some((issue) => issue.code === 'aspect'));
  // One picture, cropped for Instagram only: X still sees the whole tall picture, and Instagram the square.
  const mixed = post({ media: [{ mediaId: 'tall' }], networks: { instagram: { media: [{ mediaId: 'tall', edit: { rotate: 90, flipX: false, flipY: false } }] } } });
  const issues = validatePost(mixed, context([account('instagram'), account('x')]));
  assert.ok(issues.some((issue) => issue.code === 'aspect' && issue.network === 'instagram'), 'turned sideways it is too wide for Instagram');
});

test('a network with no words and no picture of its own is stopped, even when another network has the only picture', () => {
  const onlyInstagram = post({ caption: '', networks: { instagram: { media: [{ mediaId: 'square' }] } } });
  const issues = validatePost(onlyInstagram, context([account('instagram'), account('bluesky')]));
  assert.deepEqual(
    issues.filter((issue) => issue.code === 'empty-network').map((issue) => issue.network),
    ['bluesky']
  );
  assert.ok(!issues.some((issue) => issue.code === 'empty'), 'the post as a whole has something');
  // Nothing anywhere: the one error for the whole post, not one per network.
  const nothing = validatePost(post({ caption: '' }), context([account('bluesky'), account('x')]));
  assert.deepEqual(
    nothing.filter((issue) => issue.level === 'error').map((issue) => issue.code),
    ['empty']
  );
});

test('TikTok takes videos from here, and Check again asks its status whenever the send kept a publish id', () => {
  assert.match(takesPost('tiktok', 'post', ['image']) ?? '', /^TikTok takes videos from here/);
  assert.equal(takesPost('tiktok', 'post', ['video']), null);
  const pictures = validatePost(post({ media: [{ mediaId: 'square' }] }), context([account('tiktok')]));
  assert.ok(pictures.some((issue) => issue.level === 'left-out' && issue.network === 'tiktok'));
  const inbox = post({ caption: '', networks: { tiktok: { settings: { destination: 'inbox' } as never } } });
  assert.ok(checkAgainBlocker(inbox, 'tiktok', ['video']));
  assert.equal(checkAgainBlocker(inbox, 'tiktok', ['video'], true), null);
});

test('a try still waiting stops when the series is paused or ended after its run, as well as when the run is skipped', () => {
  const runAt = NOW - 10 * MINUTE;
  const daily: RepeatRule = { every: 'day', interval: 1, paused: false, skipped: [] };
  const series = post({ at: runAt - 3 * DAY, repeat: daily });
  assert.equal(runStopped(series, runAt, NOW), null);
  assert.equal(runStopped({ ...series, repeat: { ...daily, paused: true, pausedAt: runAt + MINUTE } }, runAt, NOW), 'The series was paused before this run went out');
  assert.equal(runStopped({ ...series, repeat: { ...daily, endedAt: runAt + MINUTE } }, runAt, NOW), 'The series was ended before this run went out');
  assert.equal(runStopped({ ...series, repeat: { ...daily, skipped: [runAt] } }, runAt, NOW), 'This run was skipped before it went out');
  assert.equal(runStopped({ ...series, state: 'draft' }, runAt, NOW), 'The post was turned back into a draft before it went out');
  // An end still to come doesn't stop today's try.
  assert.equal(runStopped({ ...series, repeat: { ...daily, endedAt: NOW + DAY } }, runAt, NOW), null);
});

test('a one-off post is dealt with however late it is; a series looks back a week', () => {
  assert.equal(lookFrom(post({ at: NOW - 8 * DAY }), NOW), -Infinity);
  assert.equal(lookFrom(post({ at: NOW - 8 * DAY, sentThrough: NOW - 8 * DAY }), NOW), NOW - 8 * DAY + 1);
  const series = post({ at: NOW - 30 * DAY, repeat: { every: 'day', interval: 1, paused: false, skipped: [] } });
  assert.equal(lookFrom(series, NOW), NOW - 7 * DAY);
});

test('one look answers every plug check that came due while the app was closed', () => {
  const postedAt = NOW - 13 * HOUR;
  // The 6 and 12 hour checks are both due: one look makes both, so neither is left behind.
  assert.deepEqual(plugChecksDue(postedAt, 0, NOW), { done: 2, latest: postedAt + 12 * HOUR });
  assert.deepEqual(plugChecksDue(postedAt, 1, NOW), { done: 2, latest: postedAt + 12 * HOUR });
  assert.equal(plugChecksDue(postedAt, 2, NOW), null, 'the 18 hour check is still to come');
  assert.equal(plugChecksDue(NOW - 5 * HOUR, 0, NOW), null);
  assert.deepEqual(plugChecksDue(NOW - 20 * HOUR, 0, NOW), { done: 3, latest: NOW - 2 * HOUR });
});
