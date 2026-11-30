// Social: the rules that keep a post from going out twice, going out empty,
// or going out when the person didn't mean it to. A saved series keeps the
// runs it already dealt with, a new rhythm keeps the person's skips, a
// network with no words of its own is stopped before it sends, Check again
// only searches for posts it can tell apart (and never says "not there" when
// the search can't see the post), the calendar leaves out runs from before a
// series' current times but keeps what went out, a server error or no answer
// while posting is "unsure" rather than a second try, a call that never
// answers gives up, and a follow-up or plug cut off mid-send is looked at
// again once it is clearly cut off.

import { mock, test } from 'node:test';
import assert from 'node:assert/strict';
import { changeRepeat, scheduleFromAfterSave, sentThroughAfterSave } from '@/lib/social/schedule';
import { occurrences } from '@/lib/social/status';
import { canSearchFor, checkAgainBlocker, validatePost, type MediaInfo } from '@/lib/social/validate';
import { SocialSendError, answerWait, readJson, sendRequest, type ConnectorContext } from '@/lib/social/connectors/types';
import { pendingOf } from '@/lib/social/sender';
import type { Delivery, RepeatRule, SocialAccount, SocialPost } from '@/lib/social/types';

const AMS = 'Europe/Amsterdam';
const MINUTE = 60_000;
const NOW = 1_900_000_000_000;

function post(extra: Partial<SocialPost> = {}): SocialPost {
  return {
    id: 'p',
    workspaceId: 'w',
    state: 'scheduled',
    at: NOW + 60 * MINUTE,
    timeZone: AMS,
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

const media = new Map<string, MediaInfo>([['square', { id: 'square', name: 'square.jpg', kind: 'image', type: 'image/jpeg', size: 100_000, width: 1000, height: 1000 }]]);

const weekly: RepeatRule = { every: 'week', interval: 1, paused: false, skipped: [] };

test('a saved series keeps the runs it dealt with; a new start or rhythm counts every run up to now as dealt with', () => {
  const series = post({ repeat: weekly, sentThrough: NOW - 7 * 24 * 60 * MINUTE });
  // Only the words changed: the runs already sent stay sent, the next one still goes.
  assert.equal(sentThroughAfterSave(series, { ...series, sentThrough: undefined }, NOW), series.sentThrough);
  // A new time: nothing from before now goes out late or shows as missed.
  assert.equal(sentThroughAfterSave(series, { ...series, at: NOW - 30 * 24 * 60 * MINUTE }, NOW), NOW);
  assert.equal(sentThroughAfterSave(series, { ...series, repeat: { ...weekly, interval: 2 } }, NOW), NOW);
  // A series sent through a time still to come (a run sent early with Post now) keeps it.
  const ahead = { ...series, sentThrough: NOW + 5 * MINUTE };
  assert.equal(sentThroughAfterSave(ahead, { ...ahead, at: NOW + 60 * MINUTE }, NOW), NOW + 5 * MINUTE);
  // A brand new series starts from now, a single post starts afresh.
  assert.equal(sentThroughAfterSave(undefined, series, NOW), NOW);
  assert.equal(sentThroughAfterSave(undefined, post(), NOW), undefined);
  assert.equal(sentThroughAfterSave(post(), post({ at: NOW + 120 * MINUTE }), NOW), undefined);
});

test('a new rhythm keeps the skipped runs, the pause and the end; weekdays are always 1', () => {
  const existing: RepeatRule = { every: 'day', interval: 1, paused: true, pausedAt: NOW - MINUTE, skipped: [NOW + MINUTE], endedAt: NOW + 99 * MINUTE };
  assert.deepEqual(changeRepeat(existing, 'week', 3), { ...existing, every: 'week', interval: 3 });
  assert.equal(changeRepeat(existing, 'weekday', 5).interval, 1);
  assert.equal(changeRepeat(null, 'month', 0).interval, 1);
  assert.equal(changeRepeat(null, 'day', 250).interval, 99);
  assert.equal(changeRepeat(null, 'day', 2.7).interval, 2);
  assert.deepEqual(changeRepeat(null, 'day', 2), { every: 'day', interval: 2, paused: false, skipped: [] });
});

test("a network whose own caption is empty doesn't go out with no words", () => {
  const accounts = [account('x'), account('bluesky')];
  const context = { accounts, media, now: NOW, desktop: true, publicMedia: true, scheduling: true };
  const emptied = post({ networks: { bluesky: { caption: '' } } });
  const issues = validatePost(emptied, context);
  assert.deepEqual(
    issues.filter((issue) => issue.code === 'empty-network').map((issue) => [issue.network, issue.level, issue.message]),
    [['bluesky', 'error', 'Write a caption for Bluesky, or add a picture or a video']]
  );
  // Words only on one network's own caption are enough for that one.
  const ownWords = validatePost(post({ caption: '', networks: { x: { caption: 'Only on X' } } }), { ...context, accounts: [account('x')] });
  assert.ok(!ownWords.some((issue) => issue.code === 'empty-network'));
  // A picture is enough, and a draft can be anything.
  assert.ok(!validatePost({ ...emptied, media: [{ mediaId: 'square' }] }, context).some((issue) => issue.code === 'empty-network'));
  assert.ok(!validatePost({ ...emptied, state: 'draft' }, { ...context, scheduling: false }).some((issue) => issue.code === 'empty-network'));
});

test('Check again only searches for a post it can tell apart from the others', () => {
  assert.equal(canSearchFor(post(), 'bluesky'), true);
  assert.equal(canSearchFor(post({ caption: '   ' }), 'bluesky'), false);
  assert.equal(canSearchFor(post({ kind: 'story' }), 'instagram'), false);
  assert.equal(canSearchFor(post({ caption: '', networks: { x: { caption: 'Only on X' } } }), 'x'), true);
  assert.equal(canSearchFor(post({ caption: '', networks: { x: { caption: 'Only on X' } } }), 'bluesky'), false);
  assert.equal(canSearchFor(post({ networks: { bluesky: { caption: '' } } }), 'bluesky'), false);
  assert.equal(checkAgainBlocker(post({ kind: 'story' }), 'instagram'), "Stories can't be looked up from here");
  // TikTok's list holds only public videos on the profile.
  const tiktok = (settings: Record<string, unknown>) => post({ networks: { tiktok: { settings: { privacy: 'PUBLIC_TO_EVERYONE', destination: 'profile', ...settings } as never } } });
  assert.equal(checkAgainBlocker(tiktok({}), 'tiktok', ['video']), null);
  assert.equal(checkAgainBlocker(tiktok({ destination: 'inbox' }), 'tiktok', ['video']), "Posts sent to the TikTok inbox can't be looked up");
  assert.equal(checkAgainBlocker(tiktok({ privacy: 'SELF_ONLY' }), 'tiktok', ['video']), 'TikTok only shows apps the videos everyone can see');
  assert.equal(checkAgainBlocker(tiktok({}), 'tiktok', ['image']), 'TikTok only shows apps videos, not photo posts');
});

test("the calendar leaves out runs from before a series' current times, and keeps what went out at its old times", () => {
  const DAY = 24 * 60 * MINUTE;
  const at = (day: number, hour: number) => Date.UTC(2026, 10, day, hour, 0);
  const now = at(28, 14);
  const daily: RepeatRule = { every: 'day', interval: 1, paused: false, skipped: [] };
  const shown = (list: ReturnType<typeof occurrences>) => list.map((item) => [new Date(item.run.at).toISOString().slice(5, 16), item.status]);
  const accounts = () => ['a'];

  // Saving a series keeps its start unless the times change; a new one starts counting now.
  const kept = post({ repeat: daily, scheduleFrom: NOW - DAY });
  const newWords = post({ repeat: daily, scheduleFrom: NOW - DAY, caption: 'New words' });
  assert.equal(scheduleFromAfterSave(kept, newWords, NOW), NOW - DAY);
  assert.equal(scheduleFromAfterSave(kept, { ...kept, at: NOW + MINUTE }, NOW), NOW);
  assert.equal(scheduleFromAfterSave(undefined, kept, NOW), NOW);
  assert.equal(scheduleFromAfterSave(undefined, post(), NOW), undefined);

  // A new daily series whose first day is three days back, saved at 14:00: nothing before now, today's 09:00 included.
  const fresh = post({ id: 'fresh', at: at(25, 9), timeZone: 'UTC', repeat: daily, accountIds: ['a'], scheduleFrom: now, sentThrough: now });
  assert.deepEqual(shown(occurrences([fresh], [], now - 7 * DAY, now + 2 * DAY, now, accounts)), [
    ['11-29T09:00', 'scheduled'],
    ['11-30T09:00', 'scheduled'],
  ]);

  // A 09:00 series moved to 10:00 at 14:00: the 09:00 posts that went out stay, the 10:00 runs before now never were.
  const moved = post({ id: 'moved', at: at(18, 10), timeZone: 'UTC', repeat: daily, accountIds: ['a'], scheduleFrom: now, sentThrough: now });
  const sent = [27, 28].map((day) => delivery({ id: `d${day}`, postId: 'moved', accountId: 'a', runAt: at(day, 9), status: 'posted' }));
  assert.deepEqual(shown(occurrences([moved], sent, at(27, 0), at(30, 0), now, accounts)), [
    ['11-27T09:00', 'posted'],
    ['11-28T09:00', 'posted'],
    ['11-29T10:00', 'scheduled'],
  ]);

  // A series saved before scheduleFrom existed: a run more than a day late with nothing sent still says so.
  const older = post({ id: 'older', at: at(25, 9), timeZone: 'UTC', repeat: daily, accountIds: ['a'] });
  assert.deepEqual(shown(occurrences([older], [], at(25, 0), at(26, 0), now, accounts)), [['11-25T09:00', 'missed']]);
});

function contextWith(answer: () => Promise<Response>, signal?: AbortSignal): ConnectorContext {
  return { fetch: (() => answer()) as unknown as typeof fetch, signal, saveSecrets: async () => {} };
}

async function sendError(work: Promise<unknown>): Promise<SocialSendError> {
  try {
    await work;
  } catch (error) {
    assert.ok(error instanceof SocialSendError, `a SocialSendError, not ${String(error)}`);
    return error;
  }
  assert.fail('it should have thrown');
}

test("a server error or no answer while posting is unsure, never a second try; elsewhere it's tried again", async () => {
  const quiet = console.error;
  console.error = () => {};
  try {
    const down = () => Promise.resolve(new Response('{"error":"Bad gateway"}', { status: 502 }));
    const posting = await sendError(sendRequest(contextWith(down), 'Bluesky', 'https://pds.example/post', { method: 'POST' }, { unsureOnTimeout: true }));
    assert.equal(posting.unsure, true);
    assert.equal(posting.retry, false);
    // A call that makes nothing (an upload, a read) answers as it was, and readJson says try again.
    const upload = await sendRequest(contextWith(down), 'Bluesky', 'https://pds.example/blob', { method: 'POST' });
    const reading = await sendError(readJson(upload, 'Bluesky'));
    assert.equal(reading.retry, true);
    assert.equal(reading.unsure, false);
    // Instagram and Threads read their container after a server error, so they get the answer back.
    const checked = await sendRequest(contextWith(down), 'Instagram', 'https://graph.example/publish', { method: 'POST' }, { unsureOnTimeout: true, unsureOnServerError: false });
    assert.equal(checked.status, 502);

    const lost = () => Promise.reject(new TypeError('Load failed'));
    assert.equal((await sendError(sendRequest(contextWith(lost), 'Bluesky', 'https://pds.example/post', {}, { unsureOnTimeout: true }))).unsure, true);
    const offline = await sendError(sendRequest(contextWith(lost), 'Bluesky', 'https://pds.example/blob', {}));
    assert.equal(offline.retry, true);
    // A 4xx while posting is the post itself: the network said no, so nothing went out.
    const refused = await sendRequest(contextWith(() => Promise.resolve(new Response('{}', { status: 400 }))), 'Bluesky', 'https://pds.example/post', {}, { unsureOnTimeout: true });
    assert.equal(refused.status, 400);

    const stop = new AbortController();
    stop.abort();
    const stopped = await sendError(sendRequest(contextWith(lost, stop.signal), 'Bluesky', 'https://pds.example/post', {}, { unsureOnTimeout: true }));
    assert.equal(stopped.message, 'Stopped');
    assert.equal(stopped.unsure, false);
  } finally {
    console.error = quiet;
  }
});

test("a call that never answers gives up after its wait, so one stuck connection can't hold up every post after it", async () => {
  const quiet = console.error;
  console.error = () => {};
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    let seen: AbortSignal | undefined;
    const never: ConnectorContext = {
      fetch: ((_url: string, init: RequestInit) => {
        seen = init.signal ?? undefined;
        return new Promise<Response>(() => {});
      }) as unknown as typeof fetch,
      saveSecrets: async () => {},
    };
    assert.equal(answerWait({}), 2 * 60_000);
    // A big body gets longer, at about 50 kB a second.
    assert.equal(answerWait({ body: new Uint8Array(5_000_000) }), 2 * 60_000 + 100_000);

    let settled = false;
    const posting = sendError(sendRequest(never, 'X', 'https://api.example/2/tweets', { method: 'POST' }, { unsureOnTimeout: true })).finally(() => {
      settled = true;
    });
    mock.timers.tick(2 * 60_000 - 1);
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(settled, false, 'still waiting a moment before the limit');
    mock.timers.tick(1);
    const error = await posting;
    assert.equal(error.unsure, true, 'the post may have gone out');
    assert.equal(error.message, "X didn't answer in time while posting");
    assert.equal(seen?.aborted, true, 'the call itself is stopped too');

    const reading = sendError(sendRequest(never, 'X', 'https://api.example/2/users/me', {}));
    mock.timers.tick(2 * 60_000);
    const later = await reading;
    assert.equal(later.retry, true);
    assert.equal(later.unsure, false);
  } finally {
    mock.timers.reset();
    console.error = quiet;
  }
});

function delivery(extra: Partial<Delivery>): Delivery {
  return { id: 'd', postId: 'p', workspaceId: 'w', runAt: NOW, accountId: 'a', network: 'bluesky', status: 'posted', attempts: 1, postedAt: NOW, remoteId: 'r', updatedAt: NOW, ...extra };
}

test('the sender comes back to a follow-up or plug still sending once it is clearly cut off, and nothing after it goes first', () => {
  const tenMinutes = 10 * MINUTE;
  // A follow-up on its way: the next one waits for it, even when its own time has come.
  const cutOff = delivery({
    followUps: [
      { status: 'sending', dueAt: NOW },
      { status: 'waiting', dueAt: NOW + MINUTE },
    ],
  });
  assert.equal(pendingOf(cutOff), NOW + tenMinutes);
  assert.equal(pendingOf(delivery({ followUps: [{ status: 'posted', dueAt: NOW }, { status: 'waiting', dueAt: NOW + 5 * MINUTE }] })), NOW + 5 * MINUTE);
  // A plug on its way, and a plug still waiting for its first look at 6 hours.
  assert.equal(pendingOf(delivery({ plug: { plugId: 'g', checks: [NOW], status: 'sending' } })), NOW + tenMinutes);
  assert.equal(pendingOf(delivery({ plug: { plugId: 'g', checks: [], status: 'waiting' } })), NOW + 6 * 60 * MINUTE);
  // Finished records need nothing more; a try again is due at its time.
  assert.equal(pendingOf(delivery({ followUps: [{ status: 'failed', dueAt: NOW }, { status: 'skipped', dueAt: NOW + MINUTE }], plug: { plugId: 'g', checks: [NOW], status: 'done' } })), undefined);
  assert.equal(pendingOf(delivery({ status: 'retrying', nextTryAt: NOW + 5 * MINUTE })), NOW + 5 * MINUTE);
  assert.equal(pendingOf(delivery({ status: 'unsure' })), undefined);
});
