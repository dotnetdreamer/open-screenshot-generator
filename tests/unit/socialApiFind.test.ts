// Social: Check again through each network's own API. Every connector that
// can look a post up by its words answers the same way: the one post made
// since the send with those words, and only from a list that holds all the
// account made since then; "not there" only from such a list with none; and
// "can't tell" for two, for a list cut short, for a post whose time the
// network didn't give, and for a send without words.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { onlyMatch, type Connector, type ConnectorContext, type Published } from '@/lib/social/connectors/types';
import { bluesky } from '@/lib/social/connectors/bluesky';
import { facebook } from '@/lib/social/connectors/facebook';
import { instagram } from '@/lib/social/connectors/instagram';
import { pinterest } from '@/lib/social/connectors/pinterest';
import { threads } from '@/lib/social/connectors/threads';
import { tiktok } from '@/lib/social/connectors/tiktok';
import { x } from '@/lib/social/connectors/x';
import { youtube } from '@/lib/social/connectors/youtube';
import type { NetworkId, SocialAccount } from '@/lib/social/types';

const AFTER = Date.parse('2026-12-03T10:00:00Z');

/** A post as a test lists it: its id, words, and minutes after the send it was made (null: the network gave no time). */
interface Item {
  id: string;
  text: string;
  minutes: number | null;
}

const at = (item: Item) => (item.minutes === null ? undefined : new Date(AFTER + item.minutes * 60_000).toISOString());

function json(body: unknown): Response {
  return new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
}

function account(network: NetworkId, details: Record<string, string>): SocialAccount {
  return { id: `${network}-1`, workspaceId: 'w', network, remoteId: details.userId ?? 'r-1', handle: 'maker', name: 'Maker', details, status: 'ok', connectedAt: 0 };
}

const fresh = { accessToken: 'token', expiresAt: String(Date.now() + 3_600_000) };

/** Each network: its connector, the account and keys it asks with, and one page of its own list in its own shape. */
interface Network {
  name: string;
  connector: Connector;
  account: SocialAccount;
  secrets: Record<string, string>;
  page: (items: Item[], more: boolean, url: string, index: number) => Response;
  /** The id Check again answers with for an item. */
  id: (item: Item) => string;
}

const NETWORKS: Network[] = [
  {
    name: 'Pinterest',
    connector: pinterest,
    account: account('pinterest', {}),
    secrets: fresh,
    page: (items, more) => json({ items: items.map((item) => ({ id: item.id, title: '', description: item.text, created_at: at(item) })), bookmark: more ? 'more' : null }),
    id: (item) => item.id,
  },
  {
    name: 'Bluesky',
    connector: bluesky,
    account: account('bluesky', { did: 'did:plc:maker' }),
    secrets: { password: 'app-password' },
    page: (items, more) =>
      json({
        feed: items.map((item) => ({ post: { uri: `at://did:plc:maker/app.bsky.feed.post/${item.id}`, cid: `cid-${item.id}`, author: { did: 'did:plc:maker', handle: 'maker.bsky.social' }, record: { text: item.text, createdAt: at(item) } } })),
        ...(more ? { cursor: 'more' } : {}),
      }),
    id: (item) => `at://did:plc:maker/app.bsky.feed.post/${item.id}`,
  },
  {
    name: 'Facebook',
    connector: facebook,
    account: account('facebook', { pageId: 'p1' }),
    secrets: { pageToken: 'PAGE-TOKEN' },
    page: (items, more, url, index) => json({ data: items.map((item) => ({ id: item.id, message: item.text, created_time: at(item), permalink_url: `https://www.facebook.com/${item.id}` })), paging: more ? { next: `${new URL(url).origin}/next-${index}` } : {} }),
    id: (item) => item.id,
  },
  {
    name: 'Instagram',
    connector: instagram,
    account: account('instagram', { login: 'instagram', igUserId: '1784' }),
    secrets: { accessToken: 'IG-TOKEN' },
    page: (items, more, url, index) => json({ data: items.map((item) => ({ id: item.id, caption: item.text, timestamp: at(item), permalink: `https://www.instagram.com/p/${item.id}/`, media_type: 'IMAGE' })), paging: more ? { next: `${new URL(url).origin}/next-${index}` } : {} }),
    id: (item) => item.id,
  },
  {
    name: 'Threads',
    connector: threads,
    account: account('threads', { userId: 'u1' }),
    secrets: { accessToken: 'TH-TOKEN' },
    page: (items, more, url, index) => json({ data: items.map((item) => ({ id: item.id, text: item.text, timestamp: at(item), permalink: `https://www.threads.com/@maker/post/${item.id}`, media_type: 'TEXT_POST' })), paging: more ? { next: `${new URL(url).origin}/next-${index}` } : {} }),
    id: (item) => item.id,
  },
  {
    name: 'TikTok',
    connector: tiktok,
    account: account('tiktok', {}),
    secrets: fresh,
    page: (items, more, _url, index) =>
      json({
        data: { videos: items.map((item) => ({ id: item.id, title: item.text, video_description: item.text, ...(item.minutes === null ? {} : { create_time: Math.floor((AFTER + item.minutes * 60_000) / 1000) }) })), cursor: index + 1, has_more: more },
        error: { code: 'ok' },
      }),
    id: (item) => item.id,
  },
  {
    name: 'YouTube',
    connector: youtube,
    account: account('youtube', { channelId: 'UC1', uploads: 'UU1' }),
    secrets: fresh,
    page: (items, more) => json({ items: items.map((item) => ({ snippet: { publishedAt: at(item), description: item.text, resourceId: { videoId: item.id } }, contentDetails: { videoId: item.id } })), ...(more ? { nextPageToken: 'more' } : {}) }),
    id: (item) => item.id,
  },
  {
    name: 'X',
    connector: x,
    account: account('x', { auth: 'keys', userId: '42' }),
    secrets: { apiKey: 'ck', apiSecret: 'cs', accessToken: 'at', accessSecret: 'as' },
    page: (items, more) => json({ data: items.map((item) => ({ id: item.id, text: item.text, ...(item.minutes === null ? {} : { created_at: at(item) }) })), meta: more ? { next_token: 'more' } : {} }),
    id: (item) => item.id,
  },
];

/**
 * Check again over `network`, with the account's list as pages: `first`,
 * then filler made since the send. `cut` keeps every page saying there are
 * more; otherwise the first page ends the list with a post from before.
 */
async function look(network: Network, text: string, first: Item[], cut = false): Promise<{ found: Published | null | 'pending' | 'unknown'; asked: number }> {
  let asked = 0;
  const context: ConnectorContext = {
    fetch: (async (input: RequestInfo | URL) => {
      const index = asked;
      asked += 1;
      if (!cut) return network.page([...first, { id: '1000', text: 'An older post', minutes: -180 }], false, String(input), index);
      return network.page(index === 0 ? first : [{ id: `${3000 + index}`, text: `Another post ${index}`, minutes: 20 }], true, String(input), index);
    }) as typeof fetch,
    saveSecrets: async () => {},
  };
  const found = await network.connector.find!({ account: network.account, secrets: network.secrets, text, after: AFTER }, context);
  return { found, asked };
}

const idOf = (found: Published | null | 'pending' | 'unknown') => (found && typeof found === 'object' ? found.remoteId : found);

const possessive = (name: string) => (name.endsWith('s') ? `${name}'` : `${name}'s`);

for (const network of NETWORKS) {
  test(`${possessive(network.name)} Check again through its API: the one post since with the words, from a list that holds all of them; else "can't tell"`, async () => {
    const mine: Item = { id: '2001', text: 'Launch day is here', minutes: 2 };
    const other: Item = { id: '2002', text: 'Something else', minutes: 5 };
    // The one post with the words, in a list that reaches back past the send: it.
    assert.equal(idOf((await look(network, 'Launch day is here', [other, mine])).found), network.id(mine));
    // Two with the words: which one the send made can't be told.
    assert.equal((await look(network, 'Launch day is here', [{ ...mine, id: '2003', minutes: 6 }, mine])).found, 'unknown');
    // None with the words, in a list that reaches back: not there.
    assert.equal((await look(network, 'Launch day is here', [other])).found, null);
    // The audit's case: the one match in a list still going on after ten pages. Another may be further down.
    const cut = await look(network, 'Launch day is here', [other, mine], true);
    assert.deepEqual(cut, { found: 'unknown', asked: 10 });
    // And none in such a list: not "not there" either.
    assert.equal((await look(network, 'Launch day is here', [other], true)).found, 'unknown');
    // The audit's other case: a post with the words that the network gave no time for may be an older one, or the new one.
    assert.equal((await look(network, 'Launch day is here', [other, { ...mine, minutes: null }])).found, 'unknown');
    // No words to look for: can't tell, and the network isn't asked.
    assert.deepEqual(await look(network, '   ', [mine]), { found: 'unknown', asked: 0 });
  });
}

test("a Graph list whose next page is on another host isn't followed, as the token would go with it, and isn't whole: Check again can't tell", async () => {
  let asked = 0;
  const context: ConnectorContext = {
    fetch: (async () => {
      asked += 1;
      return json({ data: [{ id: '2001', message: 'Launch day is here', created_time: new Date(AFTER + 60_000).toISOString() }], paging: { next: 'https://elsewhere.example.com/next' } });
    }) as typeof fetch,
    saveSecrets: async () => {},
  };
  const found = await facebook.find!({ account: account('facebook', { pageId: 'p1' }), secrets: { pageToken: 'PAGE-TOKEN' }, text: 'Launch day is here', after: AFTER }, context);
  assert.deepEqual({ found, asked }, { found: 'unknown', asked: 1 });
});

test('the rule every API connector answers by: no words, two, a list cut short or a match without a time is "can\'t tell"', () => {
  const read = { text: (item: Item) => item.text, time: (item: Item) => (item.minutes === null ? null : AFTER + item.minutes * 60_000) };
  const mine: Item = { id: '1', text: 'Launch day is here', minutes: 2 };
  assert.equal(onlyMatch({ items: [mine], whole: true }, 'Launch day is here', AFTER, read), mine);
  assert.equal(onlyMatch({ items: [mine], whole: true }, '  ', AFTER, read), 'unknown');
  assert.equal(onlyMatch({ items: [mine, { ...mine, id: '2' }], whole: true }, 'Launch day is here', AFTER, read), 'unknown');
  assert.equal(onlyMatch({ items: [mine], whole: false }, 'Launch day is here', AFTER, read), 'unknown');
  assert.equal(onlyMatch({ items: [{ ...mine, minutes: null }], whole: true }, 'Launch day is here', AFTER, read), 'unknown');
  // Made before the send, give or take the clocks: not it.
  assert.equal(onlyMatch({ items: [{ ...mine, minutes: -5 }], whole: true }, 'Launch day is here', AFTER, read), null);
  assert.equal(onlyMatch({ items: [], whole: true }, 'Launch day is here', AFTER, read), null);
});
