// Social: the second outside audit's findings (2026-11-29), each as a rule
// that must hold. X's Check again never takes a post made only of another
// link for the one sent, and doesn't guess when there is nothing to tell it
// by; a company Page reads its own feed, and numbers without a time get the
// time they were sent; a post never takes another workspace's account; a try
// stops when its account was taken off the post; the sender notices a post
// changed under it; a follow-up goes out as it was when its post went out,
// not as a later edit still waiting for approval; files waiting follow-ups
// will send stay; and a CSV naming a network the app doesn't know holds the
// row back instead of sending it to every ticked account.

import { mock, test } from 'node:test';
import assert from 'node:assert/strict';
import { withWhatWasSent } from '@/lib/social/analytics';
import { csvNetworks, readBulkCsv } from '@/lib/social/bulk';
import { linkedin } from '@/lib/social/connectors/linkedin';
import type { ConnectorContext, Published } from '@/lib/social/connectors/types';
import { comparableX, x } from '@/lib/social/connectors/x';
import { filesWaitingIn } from '@/lib/social/quickEdit';
import { refusalToSave } from '@/lib/social/schedule';
import { changedSince, followUpToSend, runStopped } from '@/lib/social/sender';
import type { FollowUpDelivery, SocialAccount, SocialPost } from '@/lib/social/types';

mock.method(console, 'error', () => {});

const DAY = 86_400_000;
const NOW = Date.UTC(2030, 2, 18, 12, 0);
/** When the posts X lists were made: X gives every post its time, and Check again asks for it. */
const MADE = new Date(NOW + 60_000).toISOString();

function network(...answers: Array<Response | Error>) {
  const sent: string[] = [];
  const context: ConnectorContext = {
    fetch: (async (input: RequestInfo | URL, init: RequestInit = {}) => {
      sent.push(`${init.method ?? 'GET'} ${String(input)}`);
      const answer = answers.shift();
      if (!answer) throw new Error(`Nothing queued for ${String(input)}`);
      if (answer instanceof Error) throw answer;
      return answer;
    }) as typeof fetch,
    saveSecrets: async () => {},
  };
  return { context, sent };
}

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

function account(network: SocialAccount['network'], details: Record<string, string>, extra: Partial<SocialAccount> = {}): SocialAccount {
  return { id: `${network}-1`, workspaceId: 'w', network, remoteId: '42', handle: 'maker', name: 'Maker', details, status: 'ok', connectedAt: 0, ...extra };
}

function post(extra: Partial<SocialPost> = {}): SocialPost {
  return {
    id: 'p',
    workspaceId: 'w',
    state: 'scheduled',
    at: NOW,
    timeZone: 'UTC',
    timing: 'set',
    kind: 'post',
    accountIds: ['bluesky-1'],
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

const xAccount = account('x', { auth: 'keys', userId: '42' });
const KEYS = { apiKey: 'ck', apiSecret: 'cs', accessToken: 'at', accessSecret: 'as' };
const tco = (url: string, expanded: string, extra: Record<string, string> = {}) => ({ url, expanded_url: expanded, display_url: expanded.replace(/^https?:\/\//, ''), ...extra });
const idOf = (found: Published | null | 'pending' | 'unknown') => (found && typeof found === 'object' ? found.remoteId : found);

test("X Check again: a post made only of another link never matches, and a post with nothing to tell it by isn't guessed", async () => {
  const find = (text: string, context: ConnectorContext) => x.find!({ account: xAccount, secrets: KEYS, text, after: NOW }, context);
  // The outside audit's probe: both texts were links only, and with the links dropped both were empty.
  const other = network(json(200, { data: [{ id: '1', created_at: MADE, text: 'https://t.co/AAA', entities: { urls: [tco('https://t.co/AAA', 'https://example.com/other')] } }], meta: { result_count: 1 } }));
  assert.equal(await find('https://openscrgen.app/download', other.context), null);
  const same = network(json(200, { data: [{ id: '2', created_at: MADE, text: 'https://t.co/BBB', entities: { urls: [tco('https://t.co/BBB', 'https://openscrgen.app/download')] } }], meta: { result_count: 1 } }));
  assert.equal(idOf(await find('https://openscrgen.app/download', same.context)), '2');
  // Words, a link with a full stop after it, and the link X adds for a picture, which is left out.
  const words = network(
    json(200, {
      data: [{ id: '3', created_at: MADE, text: 'Launch day https://t.co/CCC. https://t.co/PIC', entities: { urls: [tco('https://t.co/CCC', 'https://openscrgen.app'), tco('https://t.co/PIC', 'https://x.com/maker/status/3/photo/1', { display_url: 'pic.x.com/abc', media_key: '3_1' })] } }],
      meta: { result_count: 1 },
    })
  );
  assert.equal(idOf(await find('Launch day https://openscrgen.app.', words.context)), '3');
  // Only a picture: no words or links to tell the post by, so nothing is asked, and only the person can say.
  const blank = network();
  assert.equal(await find('   ', blank.context), 'unknown');
  assert.equal(blank.sent.length, 0);
  assert.equal(comparableX('Read https://www.Example.com/a/ and more'), 'Read example.com/a and more');
});

test('LinkedIn: a company Page reads its own feed with reactions and comments, back to the oldest wanted; a profile reads none', async () => {
  const page = account('linkedin', { auth: 'token', person: 'urn:li:person:abc', organization: 'urn:li:organization:111' });
  const feed = network(
    json(200, {
      elements: [
        { id: 'urn:li:share:1', commentary: 'New release', createdAt: NOW - 2 * DAY, publishedAt: NOW - 2 * DAY, lifecycleState: 'PUBLISHED' },
        { id: 'urn:li:share:2', commentary: 'Not out yet', createdAt: NOW - 3 * DAY, lifecycleState: 'DRAFT' },
        { id: 'urn:li:share:3', commentary: 'Long ago', createdAt: NOW - 400 * DAY, publishedAt: NOW - 400 * DAY, lifecycleState: 'PUBLISHED' },
      ],
    }),
    json(200, { reactionSummaries: { LIKE: { count: 4 }, PRAISE: { count: 1 } }, commentSummary: { count: 2 } })
  );
  const posts = await linkedin.recent!({ account: page, secrets: { accessToken: 't' }, since: NOW - 180 * DAY }, feed.context);
  assert.deepEqual(
    posts.map((item) => [item.remoteId, item.text, item.postedAt, item.likes, item.comments]),
    [['urn:li:share:1', 'New release', NOW - 2 * DAY, 5, 2]]
  );
  assert.equal(feed.sent[0], 'GET https://api.linkedin.com/rest/posts?q=author&author=urn%3Ali%3Aorganization%3A111&count=50&start=0&sortBy=CREATED');
  assert.equal(feed.sent.length, 2, 'one page, one numbers call');

  const profile = network();
  assert.deepEqual(await linkedin.recent!({ account: account('linkedin', { auth: 'token', person: 'urn:li:person:abc' }), secrets: { accessToken: 't' }, since: 0 }, profile.context), []);
  assert.equal(profile.sent.length, 0);
});

test('numbers that come without a time or words get them from what was sent, so date ranges find them', () => {
  const numbers = { remoteId: 'urn:li:share:9', text: '', postedAt: 0, likes: 3 };
  assert.deepEqual(withWhatWasSent(numbers, { postedAt: NOW, text: 'Sent from here' }), { ...numbers, postedAt: NOW, text: 'Sent from here' });
  assert.deepEqual(withWhatWasSent({ ...numbers, postedAt: NOW - DAY, text: 'Their own' }, { postedAt: NOW, text: 'Sent' }), { ...numbers, postedAt: NOW - DAY, text: 'Their own' });
  assert.deepEqual(withWhatWasSent(numbers, undefined), numbers);
});

test("a post can't be saved with another workspace's account, and a try stops when its account was taken off", () => {
  assert.match(refusalToSave(undefined, [], [], 'w', ['w', 'other']) ?? '', /another workspace/);
  assert.equal(refusalToSave(undefined, [], [], 'w', ['w', undefined]), null);
  assert.equal(runStopped(post({ accountIds: ['bluesky-1'] }), NOW, NOW, 'bluesky-1'), null);
  assert.equal(runStopped(post({ accountIds: ['x-1'] }), NOW, NOW, 'bluesky-1'), 'The account was taken off the post before it went out');
});

test('the sender notices a post changed under it: deleted, moved, edited, skipped or paused, but not its own sentThrough', () => {
  const series = post({ repeat: { every: 'day', interval: 1, paused: false, skipped: [] } });
  assert.equal(changedSince(series, structuredClone(series)), false);
  assert.equal(changedSince(series, { ...series, sentThrough: NOW }), false);
  assert.equal(changedSince(series, undefined), true);
  assert.equal(changedSince(series, { ...series, at: NOW + DAY }), true);
  assert.equal(changedSince(series, { ...series, caption: 'Edited' }), true);
  assert.equal(changedSince(series, { ...series, accountIds: [] }), true);
  assert.equal(changedSince(series, { ...series, repeat: { ...series.repeat!, skipped: [NOW] } }), true);
  assert.equal(changedSince(series, { ...series, repeat: { ...series.repeat!, paused: true } }), true);
});

test('a follow-up goes out as it was when its post went out, never as an edit waiting for approval', () => {
  const kept: FollowUpDelivery = { status: 'waiting', dueAt: NOW, text: 'As approved', media: [{ mediaId: 'm1' }] };
  const edited = post({ followUps: [{ id: 'f', text: 'Not approved yet', delay: 60, media: [] }], approval: { status: 'waiting' } });
  assert.deepEqual(followUpToSend(kept, edited, 0), { text: 'As approved', media: [{ mediaId: 'm1' }] });
  // A record kept from before has no copy: the post as it is, unless that waits for approval.
  const old: FollowUpDelivery = { status: 'waiting', dueAt: NOW };
  assert.equal(followUpToSend(old, edited, 0), null);
  assert.deepEqual(followUpToSend(old, { ...edited, approval: undefined }, 0), { text: 'Not approved yet', media: [] });
});

test('files a waiting follow-up will send stay, and ones already sent or skipped do not hold anything', () => {
  const deliveries = [
    { followUps: [{ status: 'waiting' as const, dueAt: NOW, media: [{ mediaId: 'waits' }] }, { status: 'posted' as const, dueAt: NOW, media: [{ mediaId: 'sent' }] }] },
    { followUps: [{ status: 'sending' as const, dueAt: NOW, media: [{ mediaId: 'on-its-way' }] }, { status: 'skipped' as const, dueAt: NOW, media: [{ mediaId: 'skipped' }] }] },
    {},
  ];
  assert.deepEqual(filesWaitingIn(deliveries).sort(), ['on-its-way', 'waits']);
});

test("a CSV naming a network the app doesn't know holds the row back, and never sends it to every ticked account", () => {
  const read = readBulkCsv('file,platforms\na.png,blueskky\nb.png,bluesky\nc.png,bluesky; instagrm\nd.png,\n');
  const [typo, known, mixed, blank] = read.rows;
  const typoRow = csvNetworks(typo, {});
  assert.deepEqual(typoRow.networks, [], 'no networks, so no accounts');
  assert.match(typoRow.hold ?? '', /blueskky, which isn't a network the app knows/);
  assert.deepEqual(csvNetworks(known, { hold: 'old reason' }), { networks: ['bluesky'] });
  const mixedRow = csvNetworks(mixed, {});
  assert.deepEqual(mixedRow.networks, ['bluesky']);
  assert.match(mixedRow.hold ?? '', /instagrm/);
  // An empty cell leaves the row as it was.
  assert.deepEqual(csvNetworks(blank, { networks: ['x'] }), { networks: ['x'] });
});
