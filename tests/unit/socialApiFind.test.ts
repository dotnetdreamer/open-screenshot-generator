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
    // Each page's own bookmark, as Pinterest gives one (round 11: a page that leads back to one asked for is the list again).
    page: (items, more, _url, index) => json({ items: items.map((item) => ({ id: item.id, title: '', description: item.text, created_at: at(item) })), bookmark: more ? `more-${index}` : null }),
    id: (item) => item.id,
  },
  {
    name: 'Bluesky',
    connector: bluesky,
    account: account('bluesky', { did: 'did:plc:maker' }),
    secrets: { password: 'app-password' },
    page: (items, more, _url, index) =>
      json({
        feed: items.map((item) => ({ post: { uri: `at://did:plc:maker/app.bsky.feed.post/${item.id}`, cid: `cid-${item.id}`, author: { did: 'did:plc:maker', handle: 'maker.bsky.social' }, record: { text: item.text, createdAt: at(item) } } })),
        ...(more ? { cursor: `more-${index}` } : {}),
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
    page: (items, more, url, index) =>
      // The video found, asked about by its id: public and processed, as the send asked.
      /\/videos\?/.test(url)
        ? json({ items: (new URL(url).searchParams.get('id') ?? '').split(',').map((id) => ({ id, status: { uploadStatus: 'processed', privacyStatus: 'public' } })) })
        : json({ items: items.map((item) => ({ snippet: { publishedAt: at(item), description: item.text, resourceId: { videoId: item.id } }, contentDetails: { videoId: item.id } })), ...(more ? { nextPageToken: `more-${index}` } : {}) }),
    id: (item) => item.id,
  },
  {
    name: 'X',
    connector: x,
    account: account('x', { auth: 'keys', userId: '42' }),
    secrets: { apiKey: 'ck', apiSecret: 'cs', accessToken: 'at', accessSecret: 'as' },
    // A page as X sends one: its meta counts the posts on it (round 9: a page without the count says nothing).
    page: (items, more, _url, index) => json({ data: items.map((item) => ({ id: item.id, text: item.text, ...(item.minutes === null ? {} : { created_at: at(item) }) })), meta: { result_count: items.length, ...(more ? { next_token: `more-${index}` } : {}) } }),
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
  // A YouTube send always says who it asked to see the video (sender.ts searchFor): public here.
  const found = await network.connector.find!({ account: network.account, secrets: network.secrets, text, after: AFTER, ...(network.name === 'YouTube' ? { privacy: 'public' } : {}) }, context);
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

/**
 * Check again over `network` with the audit's replay: its first page (a post made since, one made before, and a
 * next page), then that page's older post given again, naming the same next page, or with `ends`, none.
 */
async function replayed(network: Network, ends: boolean): Promise<{ found: Published | null | 'pending' | 'unknown'; asked: number }> {
  let asked = 0;
  const other: Item = { id: '2002', text: 'Something else', minutes: 5 };
  const older: Item = { id: '1000', text: 'An older post', minutes: -180 };
  const context: ConnectorContext = {
    fetch: (async (input: RequestInfo | URL) => {
      const index = asked;
      asked += 1;
      // Every answer after the first is the first page's own: its next page the one asked for already (index 0).
      return index === 0 ? network.page([other, older], true, String(input), 0) : network.page([older], !ends, String(input), 0);
    }) as typeof fetch,
    saveSecrets: async () => {},
  };
  const found = await network.connector.find!({ account: network.account, secrets: network.secrets, text: 'Launch day is here', after: AFTER, ...(network.name === 'YouTube' ? { privacy: 'public' } : {}) }, context);
  return { found, asked };
}

for (const network of NETWORKS) {
  test(`the audit's case: ${possessive(network.name)} Check again through its API never takes a page given again for the list's end: "can't tell", never "not there" (round 11)`, async () => {
    // The six that stop a page past the first older post get the first page's older post and next page again (round 10:
    // "not there"). Pinterest reads its list to the end, and X's holds nothing older: for them, the page given again ends it.
    const ends = network.name === 'Pinterest' || network.name === 'X';
    const { found, asked } = await replayed(network, ends);
    assert.equal(found, 'unknown');
    assert.equal(asked, 2, 'nothing read past the page given again');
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
  const read = { text: (item: Item) => item.text, time: (item: Item) => (item.minutes === null ? null : AFTER + item.minutes * 60_000), id: (item: Item) => item.id };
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

test("X's partial errors: a list X answers as a success that says some of it went wrong is \"can't tell\", whether it shows the post or not", async () => {
  const network = NETWORKS.find((entry) => entry.name === 'X')!;
  const ask = async (body: unknown) => {
    const context: ConnectorContext = { fetch: (async () => json(body)) as typeof fetch, saveSecrets: async () => {} };
    return network.connector.find!({ account: network.account, secrets: network.secrets, text: 'Launch day is here', after: AFTER }, context);
  };
  const errors = [{ title: 'Service Unavailable', detail: 'Some posts could not be loaded', type: 'about:blank' }];
  // The audit's cases: empty data with errors was "not there", and one match with errors was "posted".
  assert.equal(await ask({ errors }), 'unknown');
  assert.equal(await ask({ data: [], errors }), 'unknown');
  assert.equal(await ask({ data: [{ id: '2001', text: 'Launch day is here', created_at: new Date(AFTER + 60_000).toISOString() }], errors }), 'unknown');
  // The same in X's own form, with the page's meta (round 8): the errors alone make it "can't tell".
  assert.equal(await ask({ meta: { result_count: 0 }, errors }), 'unknown');
  assert.equal(await ask({ data: [{ id: '2001', text: 'Launch day is here', created_at: new Date(AFTER + 60_000).toISOString() }], meta: { result_count: 1 }, errors }), 'unknown');
  // Without errors, the same answers as ever, from a page as X sends one: its posts and its meta.
  assert.equal(idOf(await ask({ data: [{ id: '2001', text: 'Launch day is here', created_at: new Date(AFTER + 60_000).toISOString() }], meta: { result_count: 1 } })), '2001');
  assert.equal(await ask({ meta: { result_count: 0 } }), null);
});

test("X's Check again reads only a page of X's own shape: no answer, an empty one, or one without its meta is \"can't tell\", never \"not there\" (round 8)", async () => {
  const network = NETWORKS.find((entry) => entry.name === 'X')!;
  const ask = async (body: unknown) => {
    const context: ConnectorContext = { fetch: (async () => json(body)) as typeof fetch, saveSecrets: async () => {} };
    return network.connector.find!({ account: network.account, secrets: network.secrets, text: 'Launch day is here', after: AFTER }, context);
  };
  const mine = { id: '2001', text: 'Launch day is here', created_at: new Date(AFTER + 60_000).toISOString() };
  // The audit's cases: JSON null and {} were "not there".
  assert.equal(await ask(null), 'unknown');
  assert.equal(await ask({}), 'unknown');
  // No meta, so nothing says the list ends there: even a match can't be the only one.
  assert.equal(await ask({ data: [] }), 'unknown');
  assert.equal(await ask({ data: [mine] }), 'unknown');
  // Posts that aren't a list, a meta that isn't one, a next page's token that isn't a string.
  assert.equal(await ask({ data: {}, meta: { result_count: 0 } }), 'unknown');
  assert.equal(await ask({ data: [mine], meta: [] }), 'unknown');
  assert.equal(await ask({ data: [mine], meta: { next_token: 7 } }), 'unknown');
  assert.equal(await ask({ data: [mine], meta: { next_token: 0 } }), 'unknown');
  assert.equal(await ask([mine]), 'unknown');
  // X's own shape: read as ever.
  assert.equal(idOf(await ask({ data: [mine], meta: { result_count: 1 } })), '2001');
  assert.equal(await ask({ meta: { result_count: 0 } }), null);
});

test("X's Check again reads a page only as X counts it: a meta without its count, a count with no posts or another number of them, and a post without its id or words are \"can't tell\" (round 9)", async () => {
  const network = NETWORKS.find((entry) => entry.name === 'X')!;
  const ask = async (body: unknown) => {
    const context: ConnectorContext = { fetch: (async () => json(body)) as typeof fetch, saveSecrets: async () => {} };
    return network.connector.find!({ account: network.account, secrets: network.secrets, text: 'Launch day is here', after: AFTER }, context).catch((error: Error) => error);
  };
  const mine = { id: '2001', text: 'Launch day is here', created_at: new Date(AFTER + 60_000).toISOString() };
  // The audit's cases: a meta that counts nothing, and a count of posts with none listed, were "not there".
  assert.equal(await ask({ meta: {} }), 'unknown');
  assert.equal(await ask({ meta: { result_count: 1 } }), 'unknown');
  assert.equal(await ask({ data: [], meta: { result_count: 1 } }), 'unknown');
  // The audit's other case: the post with the words but no id was "posted" at /status/undefined.
  assert.equal(await ask({ data: [{ text: mine.text, created_at: mine.created_at }], meta: { result_count: 1 } }), 'unknown');
  // Others like them: more posts listed than counted, a count that isn't a whole number, an id that isn't X's, no words, a
  // post that isn't one.
  assert.equal(await ask({ data: [mine, { ...mine, id: '2002', text: 'Other' }], meta: { result_count: 1 } }), 'unknown');
  assert.equal(await ask({ data: [mine], meta: { result_count: '1' } }), 'unknown');
  assert.equal(await ask({ data: [mine], meta: { result_count: 0.5 } }), 'unknown');
  assert.equal(await ask({ data: [{ ...mine, id: 'abc' }], meta: { result_count: 1 } }), 'unknown');
  assert.equal(await ask({ data: [{ ...mine, id: 2001 }], meta: { result_count: 1 } }), 'unknown');
  assert.equal(await ask({ data: [{ id: '2001', created_at: mine.created_at }], meta: { result_count: 1 } }), 'unknown');
  assert.equal(await ask({ data: [null], meta: { result_count: 1 } }), 'unknown');
  // Counted right, but posts that aren't a list, or a next page's token that isn't a string (round 8's rules, each with a
  // page only it turns away now that a page must carry its count).
  assert.equal(await ask({ data: { 0: mine, length: 1 }, meta: { result_count: 1 } }), 'unknown');
  assert.equal(await ask({ data: [mine], meta: { result_count: 1, next_token: 0 } }), 'unknown');
  // As X sends a page: read as ever.
  assert.equal(idOf((await ask({ data: [mine], meta: { result_count: 1 } })) as Published), '2001');
  assert.equal(await ask({ meta: { result_count: 0 } }), null);
  assert.equal(await ask({ data: [], meta: { result_count: 0 } }), null);
});

test("every API Check again takes a post only with the id the app keeps for it, from a list whose every entry is a post: a match without its id, or an entry that isn't one, is \"can't tell\" (round 9)", async () => {
  const text = 'Launch day is here';
  const when = new Date(AFTER + 60_000).toISOString();
  const seconds = Math.floor((AFTER + 60_000) / 1000);
  // Each network's list with the one post that has the words, and no id.
  const noId: Record<string, unknown> = {
    Pinterest: { items: [{ title: '', description: text, created_at: when }], bookmark: null },
    Bluesky: { feed: [{ post: { cid: 'cid-1', author: { did: 'did:plc:maker', handle: 'maker.bsky.social' }, record: { text, createdAt: when } } }] },
    Facebook: { data: [{ message: text, created_time: when }], paging: {} },
    Instagram: { data: [{ caption: text, timestamp: when, media_type: 'IMAGE' }], paging: {} },
    Threads: { data: [{ text, timestamp: when, media_type: 'TEXT_POST' }], paging: {} },
    TikTok: { data: { videos: [{ title: text, video_description: text, create_time: seconds }], cursor: 1, has_more: false }, error: { code: 'ok' } },
    YouTube: { items: [{ snippet: { publishedAt: when, description: text } }] },
    X: { data: [{ text, created_at: when }], meta: { result_count: 1 } },
  };
  // Each network's list with an entry that isn't a post (null) beside the one that has the words.
  const notAPost: Record<string, unknown> = {
    Pinterest: { items: [null, { id: '2001', title: '', description: text, created_at: when }], bookmark: null },
    Bluesky: { feed: [{ post: null }, { post: { uri: 'at://did:plc:maker/app.bsky.feed.post/2001', cid: 'cid-1', author: { did: 'did:plc:maker', handle: 'maker.bsky.social' }, record: { text, createdAt: when } } }] },
    Facebook: { data: [null, { id: '2001', message: text, created_time: when }], paging: {} },
    Instagram: { data: [null, { id: '2001', caption: text, timestamp: when, media_type: 'IMAGE' }], paging: {} },
    Threads: { data: [null, { id: '2001', text, timestamp: when, media_type: 'TEXT_POST' }], paging: {} },
    TikTok: { data: { videos: [null, { id: '2001', title: text, video_description: text, create_time: seconds }], cursor: 1, has_more: false }, error: { code: 'ok' } },
    YouTube: { items: [null, { snippet: { publishedAt: when, description: text, resourceId: { videoId: '2001abcdefg' } } }] },
    X: { data: [null, { id: '2001', text, created_at: when }], meta: { result_count: 2 } },
  };
  for (const network of NETWORKS) {
    for (const [label, body] of [
      ['a match without its id', noId[network.name]],
      ['an entry that is no post', notAPost[network.name]],
    ] as const) {
      const context: ConnectorContext = {
        fetch: (async (input: RequestInfo | URL) => {
          if (network.name === 'YouTube' && /\/videos\?/.test(String(input))) return json({ items: [{ id: '2001abcdefg', status: { uploadStatus: 'processed', privacyStatus: 'public' } }] });
          return json(body);
        }) as typeof fetch,
        saveSecrets: async () => {},
      };
      const found = await network.connector.find!({ account: network.account, secrets: network.secrets, text, after: AFTER, ...(network.name === 'YouTube' ? { privacy: 'public' } : {}) }, context).catch((error: Error) => error);
      assert.equal(found, 'unknown', `${network.name}: ${label}`);
    }
  }
});

test("every other API Check again reads only a list of its network's own shape: no answer or an empty one is \"can't tell\", never \"not there\" (round 8)", async () => {
  // Each network's answer with no list in it, in place of every page.
  const empties: Record<string, unknown[]> = {
    Pinterest: [null, {}, { items: {} }, { bookmark: null }],
    Bluesky: [null, {}, { feed: {} }, { cursor: 'more' }],
    Facebook: [null, {}, { data: {} }, { paging: {} }],
    Instagram: [null, {}, { data: {} }, { paging: {} }],
    Threads: [null, {}, { data: {} }, { paging: {} }],
    TikTok: [{ data: null, error: { code: 'ok' } }, { data: {}, error: { code: 'ok' } }, { data: { videos: [], cursor: 1 }, error: { code: 'ok' } }, { data: { videos: {}, has_more: false }, error: { code: 'ok' } }],
    YouTube: [null, {}, { items: {} }, { nextPageToken: 'more' }],
  };
  for (const network of NETWORKS.filter((entry) => entry.name !== 'X')) {
    for (const body of empties[network.name]) {
      const context: ConnectorContext = {
        fetch: (async (input: RequestInfo | URL) => {
          // YouTube's own channel and video answers stay as YouTube sends them: only the upload list is empty.
          if (network.name === 'YouTube' && /\/videos\?/.test(String(input))) return json({ items: [] });
          return json(body);
        }) as typeof fetch,
        saveSecrets: async () => {},
      };
      const found = await network.connector.find!({ account: network.account, secrets: network.secrets, text: 'Launch day is here', after: AFTER, ...(network.name === 'YouTube' ? { privacy: 'public' } : {}) }, context).catch((error: Error) => error);
      assert.equal(found, 'unknown', `${network.name}: ${JSON.stringify(body)}`);
    }
  }
});

test("YouTube's Check again counts a video as the send would: one YouTube kept private when the post asked for more stays \"can't tell\", one turned down isn't there, and the video the send was told about is asked about by its id", async () => {
  const network = NETWORKS.find((entry) => entry.name === 'YouTube')!;
  const ask = async (status: Record<string, string> | null, request: { privacy?: string; ref?: string; text?: string } = {}) => {
    const urls: string[] = [];
    const context: ConnectorContext = {
      fetch: (async (input: RequestInfo | URL) => {
        const url = String(input);
        urls.push(url);
        if (/\/videos\?/.test(url)) return json({ items: status ? [{ id: '2001abcdefg', status }] : [] });
        return json({ items: [{ snippet: { publishedAt: new Date(AFTER + 60_000).toISOString(), description: 'Launch day is here', resourceId: { videoId: '2001abcdefg' } } }, { snippet: { publishedAt: new Date(AFTER - 3 * 3_600_000).toISOString(), description: 'An older video', resourceId: { videoId: '1000abcdefg' } } }] });
      }) as typeof fetch,
      saveSecrets: async () => {},
    };
    const found = await network.connector.find!({ account: network.account, secrets: network.secrets, text: request.text ?? 'Launch day is here', after: AFTER, ...(request.privacy ? { privacy: request.privacy } : {}), ...(request.ref ? { ref: request.ref } : {}) }, context);
    return { found: idOf(found), urls };
  };
  // The audit's case: the description matches, but YouTube kept the video private while the post asked for public.
  assert.equal((await ask({ uploadStatus: 'processed', privacyStatus: 'private' }, { privacy: 'public' })).found, 'unknown');
  assert.equal((await ask({ uploadStatus: 'processed', privacyStatus: 'private' }, { privacy: 'unlisted' })).found, 'unknown');
  // Asked for private, private it is: posted. Asked for public, public (or still processing): posted.
  assert.equal((await ask({ uploadStatus: 'processed', privacyStatus: 'private' }, { privacy: 'private' })).found, '2001abcdefg');
  assert.equal((await ask({ uploadStatus: 'uploaded', privacyStatus: 'public' }, { privacy: 'public' })).found, '2001abcdefg');
  // Turned down, or its processing failed: it isn't there for anyone to watch.
  assert.equal((await ask({ uploadStatus: 'rejected', privacyStatus: 'public', rejectionReason: 'duplicate' }, { privacy: 'public' })).found, null);
  assert.equal((await ask({ uploadStatus: 'failed', privacyStatus: 'public', failureReason: 'codec' }, { privacy: 'public' })).found, null);
  // A video its owner can't see by its id says nothing: the sign-in may be another channel's.
  assert.equal((await ask(null, { privacy: 'public' })).found, 'unknown');
  // The video a send was told YouTube kept private (its id kept as the ref): asked about by that id, without words.
  const byRef = await ask({ uploadStatus: 'processed', privacyStatus: 'public' }, { privacy: 'public', ref: '2001abcdefg', text: '' });
  assert.equal(byRef.found, '2001abcdefg');
  assert.ok(byRef.urls.every((url) => /\/videos\?/.test(url)) && byRef.urls.length === 1, 'only the video itself was asked about');
  assert.equal((await ask({ uploadStatus: 'processed', privacyStatus: 'private' }, { privacy: 'public', ref: '2001abcdefg', text: '' })).found, 'unknown');
});

test("YouTube's Check again confirms a video only when YouTube says who can see it, and it is exactly whom the send asked (round 8)", async () => {
  const network = NETWORKS.find((entry) => entry.name === 'YouTube')!;
  const ask = async (status: unknown, privacy?: string) => {
    let asked = 0;
    const context: ConnectorContext = {
      fetch: (async () => {
        asked += 1;
        return json({ items: [{ id: '2001abcdefg', ...(status === undefined ? {} : { status }) }] });
      }) as typeof fetch,
      saveSecrets: async () => {},
    };
    const found = await network.connector.find!({ account: network.account, secrets: network.secrets, text: '', after: AFTER, ref: '2001abcdefg', ...(privacy ? { privacy } : {}) }, context);
    return { found: idOf(found), asked };
  };
  // The audit's cases: asked for private, YouTube shows it public; and an answer with no status at all.
  assert.equal((await ask({ uploadStatus: 'processed', privacyStatus: 'public' }, 'private')).found, 'unknown');
  assert.equal((await ask(undefined, 'public')).found, 'unknown');
  // A status with no privacy YouTube names, or none at all.
  assert.equal((await ask({ uploadStatus: 'processed' }, 'public')).found, 'unknown');
  assert.equal((await ask({ uploadStatus: 'processed', privacyStatus: 'friends' }, 'public')).found, 'unknown');
  assert.equal((await ask(null, 'public')).found, 'unknown');
  // Unlisted for public, public for unlisted: seen by others than asked.
  assert.equal((await ask({ uploadStatus: 'processed', privacyStatus: 'unlisted' }, 'public')).found, 'unknown');
  assert.equal((await ask({ uploadStatus: 'processed', privacyStatus: 'public' }, 'unlisted')).found, 'unknown');
  // Exactly as asked: posted.
  for (const privacy of ['public', 'unlisted', 'private']) assert.equal((await ask({ uploadStatus: 'processed', privacyStatus: privacy }, privacy)).found, '2001abcdefg');
  // A send that can't say whom it asked: can't tell, and YouTube isn't asked.
  assert.deepEqual(await ask({ uploadStatus: 'processed', privacyStatus: 'public' }), { found: 'unknown', asked: 0 });
});

/** A row of a list as round 10's tests give it: its id (none: the network gave none), words, and minutes after the send. */
interface Row {
  id?: string;
  text: string;
  minutes: number;
}

/** One page of each network's own list, in its own shape, with each row's id only where it has one. */
function pageOf(name: string, rows: Row[], more: boolean, url: string, index: number): unknown {
  const when = (row: Row) => new Date(AFTER + row.minutes * 60_000).toISOString();
  const has = (row: Row, key: string) => (row.id === undefined ? {} : { [key]: row.id });
  switch (name) {
    case 'Pinterest':
      return { items: rows.map((row) => ({ ...has(row, 'id'), title: '', description: row.text, created_at: when(row) })), bookmark: more ? `more-${index}` : null };
    case 'Bluesky':
      return {
        feed: rows.map((row) => ({ post: { ...(row.id === undefined ? {} : { uri: `at://did:plc:maker/app.bsky.feed.post/${row.id}` }), cid: `cid-${row.text}`, author: { did: 'did:plc:maker', handle: 'maker.bsky.social' }, record: { text: row.text, createdAt: when(row) } } })),
        ...(more ? { cursor: `more-${index}` } : {}),
      };
    case 'Facebook':
      return { data: rows.map((row) => ({ ...has(row, 'id'), message: row.text, created_time: when(row) })), paging: more ? { next: `${new URL(url).origin}/next-${index}` } : {} };
    case 'Instagram':
      return { data: rows.map((row) => ({ ...has(row, 'id'), caption: row.text, timestamp: when(row), media_type: 'IMAGE' })), paging: more ? { next: `${new URL(url).origin}/next-${index}` } : {} };
    case 'Threads':
      return { data: rows.map((row) => ({ ...has(row, 'id'), text: row.text, timestamp: when(row), media_type: 'TEXT_POST' })), paging: more ? { next: `${new URL(url).origin}/next-${index}` } : {} };
    case 'TikTok':
      return { data: { videos: rows.map((row) => ({ ...has(row, 'id'), title: row.text, video_description: row.text, create_time: Math.floor((AFTER + row.minutes * 60_000) / 1000) })), cursor: index + 1, has_more: more }, error: { code: 'ok' } };
    default:
      return { items: rows.map((row) => ({ snippet: { publishedAt: when(row), description: row.text, ...(row.id === undefined ? {} : { resourceId: { videoId: row.id } }) } })), ...(more ? { nextPageToken: `more-${index}` } : {}) };
  }
}

/**
 * Check again over a network other than X, its list given as `pages` (each one's rows, and whether the network says
 * more follow; past the last, an empty page that ends the list). Answers what Check again found, by its id, and how
 * many pages of the list it asked for.
 */
async function lookThrough(network: Network, pages: Array<{ rows: Row[]; more: boolean }>): Promise<{ found: string | null; asked: number }> {
  let asked = 0;
  const context: ConnectorContext = {
    fetch: (async (input: RequestInfo | URL) => {
      const url = String(input);
      // YouTube's answer about the video found, by its id: public and processed, as the send asked.
      if (network.name === 'YouTube' && /\/videos\?/.test(url)) return json({ items: (new URL(url).searchParams.get('id') ?? '').split(',').map((id) => ({ id, status: { uploadStatus: 'processed', privacyStatus: 'public' } })) });
      const index = asked;
      asked += 1;
      const page = pages[index] ?? { rows: [], more: false };
      return json(pageOf(network.name, page.rows, page.more, url, index));
    }) as typeof fetch,
    saveSecrets: async () => {},
  };
  const found = await network.connector.find!({ account: network.account, secrets: network.secrets, text: 'Launch day is here', after: AFTER, ...(network.name === 'YouTube' ? { privacy: 'public' } : {}) }, context);
  return { found: found && typeof found === 'object' ? found.remoteId : (found as string | null), asked };
}

test("the audit's case: an older post without its id on one page, the post on the next, is \"can't tell\" through every API but X's, never \"not there\" (round 10)", async () => {
  const match: Row = { id: '2001abcdefg', text: 'Launch day is here', minutes: 2 };
  for (const network of NETWORKS.filter((entry) => entry.name !== 'X')) {
    // Round 9 dropped the older row before asking for its id, and stopped there: "not there", then a resend.
    const { found } = await lookThrough(network, [
      { rows: [{ text: 'An older post', minutes: -180 }], more: true },
      { rows: [match], more: false },
    ]);
    assert.equal(found, 'unknown', network.name);
    // An older row without its id below a list that otherwise reaches back: still a list with a row that isn't a post.
    assert.equal((await lookThrough(network, [{ rows: [match, { id: '1001abcdefg', text: 'An older post', minutes: -120 }, { text: 'An older one still', minutes: -180 }], more: false }])).found, 'unknown', `${network.name}, the row at the end`);
  }
});

test("a list counts as reaching back only once a whole page past its first older post holds only older ones: a post made since on it is \"can't tell\"; Pinterest, which doesn't say how it orders Pins, is read to its end (round 10)", async () => {
  const match: Row = { id: '2001abcdefg', text: 'Launch day is here', minutes: 2 };
  const older: Row = { id: '1001abcdefg', text: 'An older post', minutes: -180 };
  const oldest: Row = { id: '1000abcdefg', text: 'The oldest post', minutes: -600 };
  for (const network of NETWORKS.filter((entry) => entry.name !== 'X')) {
    const id = network.id({ id: '2001abcdefg', text: '', minutes: 2 });
    // The list reaches back on its first page, and the post shows on the next: not newest first, so it can't say.
    // Pinterest reads on to the end of its list, and finds it.
    const after = await lookThrough(network, [
      { rows: [older], more: true },
      { rows: [match], more: false },
    ]);
    assert.equal(after.found, network.name === 'Pinterest' ? id : 'unknown', `${network.name}: the post past the older one`);
    // Reached back, and the page after holds only older posts: the post found, after that one page more, even with
    // the network saying more follow. Pinterest reads to the end (one page more, which ends the list).
    const whole = await lookThrough(network, [
      { rows: [match, older], more: true },
      { rows: [oldest], more: true },
    ]);
    assert.deepEqual(whole, { found: id, asked: network.name === 'Pinterest' ? 3 : 2 }, `${network.name}: a page past with only older posts`);
    // None with the words, the same way: not there.
    const none = await lookThrough(network, [
      { rows: [older], more: true },
      { rows: [oldest], more: true },
    ]);
    assert.equal(none.found, null, `${network.name}: not there`);
    // No more pages after the one that reached back: the list ends there.
    assert.deepEqual(await lookThrough(network, [{ rows: [match, older], more: false }]), { found: id, asked: 1 }, `${network.name}: a list that ends`);
  }
});
