// Social: the third outside audit's findings (2026-11-29), each as a rule
// that must hold. X's Check again keeps a link's # part and the person's own
// t.co links, and answers "can't tell" rather than "not there" when it has
// nothing to search by; a company Page's feed follows LinkedIn's next page
// even after a short one; a delivery is labelled with the words it went out
// with, never a series' later edit; files a send still in doubt carried stay;
// and every tab sees the files another tab's open form holds.

import { mock, test } from 'node:test';
import assert from 'node:assert/strict';
import { sentWords } from '@/lib/social/analytics';
import { linkedin } from '@/lib/social/connectors/linkedin';
import type { ConnectorContext, Published } from '@/lib/social/connectors/types';
import { comparableX, x } from '@/lib/social/connectors/x';
import { filesWaitingIn } from '@/lib/social/quickEdit';
import type { SocialAccount, SocialPost } from '@/lib/social/types';

mock.method(console, 'error', () => {});

const DAY = 86_400_000;
const NOW = Date.UTC(2030, 2, 18, 12, 0);
/** When the posts X lists were made: X gives every post its time, and Check again asks for it. */
const MADE = new Date(NOW + 60_000).toISOString();

function network(...answers: Response[]) {
  const sent: string[] = [];
  const context: ConnectorContext = {
    fetch: (async (input: RequestInfo | URL, init: RequestInit = {}) => {
      sent.push(`${init.method ?? 'GET'} ${String(input)}`);
      const answer = answers.shift();
      if (!answer) throw new Error(`Nothing queued for ${String(input)}`);
      return answer;
    }) as typeof fetch,
    saveSecrets: async () => {},
  };
  return { context, sent };
}

const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });

function account(network: SocialAccount['network'], details: Record<string, string>): SocialAccount {
  return { id: `${network}-1`, workspaceId: 'w', network, remoteId: '42', handle: 'maker', name: 'Maker', details, status: 'ok', connectedAt: 0 };
}

const xAccount = account('x', { auth: 'keys', userId: '42' });
const KEYS = { apiKey: 'ck', apiSecret: 'cs', accessToken: 'at', accessSecret: 'as' };
const idOf = (found: Published | null | 'pending' | 'unknown') => (found && typeof found === 'object' ? found.remoteId : found);

test("X Check again: a link's # part counts, the person's own t.co links count, and nothing to search by is 'can't tell'", async () => {
  const find = (text: string, context: ConnectorContext) => x.find!({ account: xAccount, secrets: KEYS, text, after: NOW }, context);
  // The audit's probe: the same site, another # part.
  const other = network(json({ data: [{ id: '1', created_at: MADE, text: 'https://t.co/AAA', entities: { urls: [{ url: 'https://t.co/AAA', expanded_url: 'https://openscrgen.app/#/second' }] } }], meta: { result_count: 1 } }));
  assert.equal(await find('https://openscrgen.app/#/first', other.context), null);
  const same = network(json({ data: [{ id: '2', created_at: MADE, text: 'https://t.co/BBB', entities: { urls: [{ url: 'https://t.co/BBB', expanded_url: 'https://openscrgen.app/#/first' }] } }], meta: { result_count: 1 } }));
  assert.equal(idOf(await find('https://openscrgen.app/#/first', same.context)), '2');
  // The audit's other probe: a caption that is only a t.co link of the person's own is searched for, not given up on.
  const tco = network(json({ data: [{ id: '3', created_at: MADE, text: 'https://t.co/XYZ', entities: { urls: [{ url: 'https://t.co/XYZ', expanded_url: 'https://t.co/abc' }] } }], meta: { result_count: 1 } }));
  assert.equal(idOf(await find('https://t.co/abc', tco.context)), '3');
  assert.equal(tco.sent.length, 1, 'the feed was read');
  assert.equal(comparableX('https://t.co/abc'), 't.co/abc');
  // Nothing at all to search by: only the person can say, never "not there".
  const blank = network();
  assert.equal(await find('', blank.context), 'unknown');
  assert.equal(blank.sent.length, 0);
});

test("LinkedIn: a Page's feed goes on to LinkedIn's next page even after a short one, and stops where there is none", async () => {
  const page = account('linkedin', { auth: 'token', person: 'urn:li:person:abc', organization: 'urn:li:organization:111' });
  const post = (id: string, ago: number) => ({ id, commentary: id, createdAt: NOW - ago, publishedAt: NOW - ago, lifecycleState: 'PUBLISHED' });
  const numbers = () => json({ reactionSummaries: { LIKE: { count: 1 } }, commentSummary: { count: 0 } });
  const feed = network(
    json({ elements: [post('urn:li:share:1', DAY)], paging: { start: 0, count: 50, links: [{ rel: 'next', href: '/rest/posts?start=50' }] } }),
    numbers(),
    json({ elements: [post('urn:li:share:2', 2 * DAY)], paging: { start: 50, count: 50, links: [{ rel: 'prev', href: '/rest/posts?start=0' }] } }),
    numbers()
  );
  const posts = await linkedin.recent!({ account: page, secrets: { accessToken: 't' }, since: NOW - 180 * DAY }, feed.context);
  assert.deepEqual(posts.map((item) => item.remoteId), ['urn:li:share:1', 'urn:li:share:2']);
  assert.match(feed.sent[2], /start=50/);
  assert.equal(feed.sent.length, 4, 'no third page: the second had no next link');
});

test("a delivery is labelled with the words it went out with, never a series' later edit", () => {
  const post = (extra: Partial<SocialPost>) => ({ caption: 'Now', networks: {}, repeat: null, ...extra }) as SocialPost;
  const series = post({ repeat: { every: 'day', interval: 1, paused: false, skipped: [] } });
  assert.equal(sentWords({ sent: { text: 'Then', followUps: [] } }, series, 'x'), 'Then');
  assert.equal(sentWords({}, series, 'x'), undefined, "a series' caption may have changed since");
  assert.equal(sentWords({}, post({}), 'x'), 'Now', "a one-off can't change once sent");
  assert.equal(sentWords({}, post({ networks: { x: { caption: 'Own words' } } }), 'x'), 'Own words');
});

test('files a send still in doubt carried stay, and a finished one holds nothing', () => {
  const followUps = [{ id: 'f', text: 'More', delay: 0, media: [{ mediaId: 'carried' }] }];
  assert.deepEqual(filesWaitingIn([{ status: 'unsure', sent: { text: '', followUps } }]), ['carried']);
  assert.deepEqual(filesWaitingIn([{ status: 'sending', sent: { text: '', followUps } }]), ['carried']);
  assert.deepEqual(filesWaitingIn([{ status: 'failed', sent: { text: '', followUps } }]), []);
  assert.deepEqual(filesWaitingIn([{ status: 'posted', sent: { text: '', followUps } }]), []);
});

test("every tab sees the files another tab's open form holds, until that hold runs out", async () => {
  // localStorage, shared by the app's tabs.
  const items = new Map<string, string>();
  const storage = {
    get length() {
      return items.size;
    },
    key: (index: number) => Array.from(items.keys())[index] ?? null,
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => void items.set(key, value),
    removeItem: (key: string) => void items.delete(key),
  };
  (globalThis as unknown as { localStorage: typeof storage }).localStorage = storage;
  const { heldMedia, holdMedia, letGoMedia } = await import('@/lib/social/store');
  // Another tab's composer, as it writes its hold.
  storage.setItem('open-screenshot-generator.social.hold:form_other_tab', JSON.stringify({ ids: ['edited-copy'], until: Date.now() + 60_000 }));
  // A tab that closed long ago.
  storage.setItem('open-screenshot-generator.social.hold:form_gone', JSON.stringify({ ids: ['old'], until: Date.now() - 1 }));
  holdMedia('form_here', ['mine']);
  assert.deepEqual(Array.from(heldMedia()).sort(), ['edited-copy', 'mine']);
  assert.equal(storage.getItem('open-screenshot-generator.social.hold:form_gone'), null, 'an old hold is cleared');
  letGoMedia('form_here');
  assert.deepEqual(Array.from(heldMedia()), ['edited-copy']);
  assert.equal(storage.getItem('open-screenshot-generator.social.hold:form_here'), null);
});
