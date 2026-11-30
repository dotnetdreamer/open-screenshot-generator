// Social: the X and LinkedIn connectors against a fake network. Each test
// queues the answers, runs one connector call, and looks at every request it
// made. The OAuth 1.0a signing is checked against the worked example on X's
// "Creating a signature" page, and node:crypto confirms the example itself.

import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { SocialSendError, type ConnectedAccount, type ConnectorContext, type UploadFile } from '@/lib/social/connectors/types';
import { connectXWithKeys, oauth1Header, oauth1Signature, signatureBaseString, x } from '@/lib/social/connectors/x';
import { LINKEDIN_VERSION, connectLinkedInWithToken, escapeLittleText, linkedin } from '@/lib/social/connectors/linkedin';
import type { SocialAccount, XSettings } from '@/lib/social/types';

interface Sent {
  method: string;
  url: string;
  headers: Record<string, string>;
  body: BodyInit | null | undefined;
}

/** A fetch that records each request and answers from the queue, in order. An Error is thrown as a lost connection. */
function network(...answers: Array<Response | Error>) {
  const sent: Sent[] = [];
  const saved: Array<Record<string, string>> = [];
  const context: ConnectorContext = {
    fetch: (async (input: RequestInfo | URL, init: RequestInit = {}) => {
      sent.push({ method: init.method ?? 'GET', url: String(input), headers: Object.fromEntries(new Headers(init.headers).entries()), body: init.body });
      const answer = answers.shift();
      if (!answer) throw new Error(`Nothing queued for ${init.method ?? 'GET'} ${String(input)}`);
      if (answer instanceof Error) throw answer;
      return answer;
    }) as typeof fetch,
    async saveSecrets(values) {
      saved.push(values);
    },
  };
  return { context, sent, saved, unanswered: () => answers.length };
}

function json(status: number, body: unknown, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });
}

function bodyOf(request: Sent): Record<string, unknown> {
  return JSON.parse(String(request.body)) as Record<string, unknown>;
}

function lines(sent: Sent[]): string[] {
  return sent.map((request) => `${request.method} ${request.url}`);
}

function picture(name: string, alt?: string): UploadFile {
  return { blob: new Blob([new Uint8Array([1, 2, 3])], { type: 'image/png' }), type: 'image/png', name, kind: 'image', width: 1290, height: 2796, alt };
}

function video(size: number): UploadFile {
  return { blob: new Blob([new Uint8Array(size)], { type: 'video/mp4' }), type: 'video/mp4', name: 'clip.mp4', kind: 'video', width: 1080, height: 1920, duration: 12_000 };
}

/** The errors these tests cause on purpose are logged; keep them out of the output. */
function quiet(t: TestContext): void {
  t.mock.method(console, 'error', () => {});
}

function sendError(check: (error: SocialSendError) => void) {
  return (error: unknown) => {
    assert.ok(error instanceof SocialSendError, `a SocialSendError, not ${String(error)}`);
    check(error);
    return true;
  };
}

const KEYS = { apiKey: 'ck', apiSecret: 'cs', accessToken: 'at', accessSecret: 'as' };
const EVERYONE: XSettings = { replySettings: 'everyone', communityUrl: '' };

function xAccount(details: Record<string, string> = { auth: 'keys', userId: '42' }): SocialAccount {
  return { id: 'x-1', workspaceId: 'w', network: 'x', remoteId: '42', handle: 'maker', name: 'Maker', details, status: 'ok', connectedAt: 0 };
}

function xPost(text: string, extra: { media?: UploadFile[]; settings?: XSettings } = {}) {
  return { account: xAccount(), secrets: { ...KEYS }, kind: 'post' as const, text, media: extra.media ?? [], settings: extra.settings ?? EVERYONE };
}

function liAccount(): SocialAccount {
  return { id: 'li-1', workspaceId: 'w', network: 'linkedin', remoteId: 'abc123', handle: 'Ada Lovelace', name: 'Ada Lovelace', details: { auth: 'token', person: 'urn:li:person:abc123' }, status: 'ok', connectedAt: 0 };
}

function liPost(text: string, media: UploadFile[] = [], visibility: 'PUBLIC' | 'CONNECTIONS' = 'PUBLIC') {
  return { account: liAccount(), secrets: { accessToken: 'li-token' }, kind: 'post' as const, text, media, settings: { visibility } };
}

/** The fields of an OAuth 1.0a Authorization header, decoded. */
function oauthFields(header: string): Record<string, string> {
  assert.match(header, /^OAuth /);
  return Object.fromEntries(Array.from(header.matchAll(/(\w+)="([^"]*)"/g), (match) => [match[1], decodeURIComponent(match[2])]));
}

test('OAuth 1.0a signing matches the worked example on X\'s "Creating a signature" page', async () => {
  // docs.x.com/resources/fundamentals/authentication/oauth-1-0a/creating-a-signature
  const url = 'https://api.x.com/1.1/statuses/update.json';
  const consumerSecret = 'kAcSOqF21Fu85e7zjz7ZN2U4ZRhfV3WpwPAoE3Z7kBw';
  const tokenSecret = 'LswwdoUaIvS8ltyTt5jkRh4J50vUPVVHtR2YPi5kE';
  const form: Array<[string, string]> = [
    ['status', 'Hello Ladies + Gentlemen, a signed OAuth request!'],
    ['include_entities', 'true'],
  ];
  const oauth: Array<[string, string]> = [
    ['oauth_consumer_key', 'xvz1evFS4wEEPTGEFPHBog'],
    ['oauth_nonce', 'kYjzVBB8Y0ZFabxSWbWovY3uYSQ2pTgmZeNu2VS4cg'],
    ['oauth_signature_method', 'HMAC-SHA1'],
    ['oauth_timestamp', '1318622958'],
    ['oauth_token', '370773112-GmHxMAgYyLbNEtIKZeRNFsMKPR9EyMZeS9weJAEb'],
    ['oauth_version', '1.0'],
  ];
  const base =
    'POST&https%3A%2F%2Fapi.x.com%2F1.1%2Fstatuses%2Fupdate.json&include_entities%3Dtrue%26oauth_consumer_key%3Dxvz1evFS4wEEPTGEFPHBog%26oauth_nonce%3DkYjzVBB8Y0ZFabxSWbWovY3uYSQ2pTgmZeNu2VS4cg%26oauth_signature_method%3DHMAC-SHA1%26oauth_timestamp%3D1318622958%26oauth_token%3D370773112-GmHxMAgYyLbNEtIKZeRNFsMKPR9EyMZeS9weJAEb%26oauth_version%3D1.0%26status%3DHello%2520Ladies%2520%252B%2520Gentlemen%252C%2520a%2520signed%2520OAuth%2520request%2521';
  const signature = 'Ls93hJiZbQ3akF3HF3x1Bz8/zU4=';
  assert.equal(createHmac('sha1', `${consumerSecret}&${tokenSecret}`).update(base).digest('base64'), signature, "node:crypto agrees with the page's own numbers");
  assert.equal(signatureBaseString('POST', url, [...form, ...oauth]), base);
  assert.equal(await oauth1Signature('POST', url, [...form, ...oauth], consumerSecret, tokenSecret), signature);
  const header = await oauth1Header('POST', url, { apiKey: 'xvz1evFS4wEEPTGEFPHBog', apiSecret: consumerSecret, accessToken: '370773112-GmHxMAgYyLbNEtIKZeRNFsMKPR9EyMZeS9weJAEb', accessSecret: tokenSecret }, {
    nonce: 'kYjzVBB8Y0ZFabxSWbWovY3uYSQ2pTgmZeNu2VS4cg',
    timestamp: '1318622958',
    form,
  });
  assert.equal(
    header,
    'OAuth oauth_consumer_key="xvz1evFS4wEEPTGEFPHBog", oauth_nonce="kYjzVBB8Y0ZFabxSWbWovY3uYSQ2pTgmZeNu2VS4cg", oauth_signature="Ls93hJiZbQ3akF3HF3x1Bz8%2FzU4%3D", oauth_signature_method="HMAC-SHA1", oauth_timestamp="1318622958", oauth_token="370773112-GmHxMAgYyLbNEtIKZeRNFsMKPR9EyMZeS9weJAEb", oauth_version="1.0"'
  );
});

test("a signed call's query goes into the signature", async () => {
  const url = 'https://api.x.com/2/media/upload?command=STATUS&media_id=1880028106020515840';
  const fields = oauthFields(await oauth1Header('GET', url, KEYS, { nonce: 'abc', timestamp: '1700000000' }));
  const params = 'command=STATUS&media_id=1880028106020515840&oauth_consumer_key=ck&oauth_nonce=abc&oauth_signature_method=HMAC-SHA1&oauth_timestamp=1700000000&oauth_token=at&oauth_version=1.0';
  const base = `GET&${encodeURIComponent('https://api.x.com/2/media/upload')}&${encodeURIComponent(params)}`;
  assert.equal(fields.oauth_signature, createHmac('sha1', 'cs&as').update(base).digest('base64'));
});

test('an X text post is one signed POST /2/tweets with only the words', async () => {
  const net = network(json(201, { data: { id: '1890', text: 'Hello X' } }));
  const published = await x.publish(xPost('Hello X'), net.context);
  assert.deepEqual(published, { remoteId: '1890', url: 'https://x.com/maker/status/1890' });
  assert.deepEqual(lines(net.sent), ['POST https://api.x.com/2/tweets']);
  const [request] = net.sent;
  assert.equal(request.headers['content-type'], 'application/json');
  assert.deepEqual(bodyOf(request), { text: 'Hello X' }, 'everyone can reply: no reply_settings');
  // The header is a valid signature for this exact call.
  const fields = oauthFields(request.headers.authorization);
  const params = `oauth_consumer_key=ck&oauth_nonce=${fields.oauth_nonce}&oauth_signature_method=HMAC-SHA1&oauth_timestamp=${fields.oauth_timestamp}&oauth_token=at&oauth_version=1.0`;
  const base = `POST&${encodeURIComponent('https://api.x.com/2/tweets')}&${encodeURIComponent(params)}`;
  assert.equal(fields.oauth_signature, createHmac('sha1', 'cs&as').update(base).digest('base64'));
});

test('X pictures go up first, a description is set, then the post carries their ids', async () => {
  const net = network(
    json(200, { data: { id: '111', media_key: '3_111' } }),
    json(200, { data: { id: '111', associated_metadata: {} } }),
    json(200, { data: { id: '222', media_key: '3_222' } }),
    json(201, { data: { id: '1891', text: 'Two shots' } })
  );
  await x.publish(xPost('Two shots', { media: [picture('a.png', 'A phone on a desk'), picture('b.png')] }), net.context);
  assert.deepEqual(lines(net.sent), ['POST https://api.x.com/2/media/upload', 'POST https://api.x.com/2/media/metadata', 'POST https://api.x.com/2/media/upload', 'POST https://api.x.com/2/tweets']);
  const upload = net.sent[0].body;
  assert.ok(upload instanceof FormData);
  assert.equal(upload.get('media_category'), 'tweet_image');
  assert.equal((upload.get('media') as Blob).size, 3);
  assert.match(net.sent[0].headers.authorization, /^OAuth /);
  assert.deepEqual(bodyOf(net.sent[1]), { id: '111', metadata: { alt_text: { text: 'A phone on a desk' } } });
  assert.deepEqual(bodyOf(net.sent[3]), { text: 'Two shots', media: { media_ids: ['111', '222'] } });
});

test('an X video goes up in 4 MB pieces, waits for processing, then posts', async () => {
  const size = 5 * 1024 * 1024;
  const net = network(
    json(200, { data: { id: '777', media_key: '7_777', expires_after_secs: 86400 } }),
    json(200, { data: { expires_at: 1 } }),
    json(200, { data: { expires_at: 1 } }),
    json(200, { data: { id: '777', processing_info: { state: 'pending', check_after_secs: 0 } } }),
    json(200, { data: { id: '777', processing_info: { state: 'succeeded', progress_percent: 100 } } }),
    json(201, { data: { id: '1899', text: 'Watch' } })
  );
  await x.publish(xPost('Watch', { media: [video(size)] }), net.context);
  assert.deepEqual(lines(net.sent), [
    'POST https://api.x.com/2/media/upload/initialize',
    'POST https://api.x.com/2/media/upload/777/append',
    'POST https://api.x.com/2/media/upload/777/append',
    'POST https://api.x.com/2/media/upload/777/finalize',
    'GET https://api.x.com/2/media/upload?command=STATUS&media_id=777',
    'POST https://api.x.com/2/tweets',
  ]);
  assert.deepEqual(bodyOf(net.sent[0]), { media_type: 'video/mp4', total_bytes: size, media_category: 'tweet_video' });
  const pieces = [net.sent[1].body, net.sent[2].body] as FormData[];
  assert.deepEqual(
    pieces.map((form) => form.get('segment_index')),
    ['0', '1']
  );
  assert.deepEqual(
    pieces.map((form) => (form.get('media') as Blob).size),
    [4 * 1024 * 1024, 1024 * 1024]
  );
  assert.deepEqual(bodyOf(net.sent[5]), { text: 'Watch', media: { media_ids: ['777'] } });
});

test('who can reply and the community link become reply_settings and community_id', async (t) => {
  quiet(t);
  const following = network(json(201, { data: { id: '5' } }));
  await x.publish(xPost('Hi', { settings: { replySettings: 'following', communityUrl: 'https://x.com/i/communities/1493446837214187523' } }), following.context);
  assert.deepEqual(bodyOf(following.sent[0]), { text: 'Hi', reply_settings: 'following', community_id: '1493446837214187523' });
  const mentioned = network(json(201, { data: { id: '6' } }));
  await x.publish(xPost('Hi', { settings: { replySettings: 'mentionedUsers', communityUrl: '' } }), mentioned.context);
  assert.deepEqual(bodyOf(mentioned.sent[0]), { text: 'Hi', reply_settings: 'mentionedUsers' });
  const bad = network();
  await assert.rejects(
    x.publish(xPost('Hi', { settings: { replySettings: 'everyone', communityUrl: 'https://x.com/someone' } }), bad.context),
    sendError((error) => assert.equal(error.message, "That doesn't look like an X community link"))
  );
  assert.equal(bad.sent.length, 0, 'nothing is sent for a link that is not a community');
});

test('an X follow-up replies under the post before it', async () => {
  const net = network(json(201, { data: { id: '1901' } }));
  const sent = await x.reply!({ account: xAccount(), secrets: { ...KEYS }, root: { remoteId: '1890' }, parent: { remoteId: '1895' }, text: 'And another thing', media: [] }, net.context);
  assert.deepEqual(bodyOf(net.sent[0]), { text: 'And another thing', reply: { in_reply_to_tweet_id: '1895' } });
  assert.equal(sent.url, 'https://x.com/maker/status/1901');
});

test("X's duplicate answer gets a plain sentence; 429 says try again", async (t) => {
  quiet(t);
  const duplicate = network(json(403, { detail: 'You are not allowed to create a Tweet with duplicate content.', type: 'about:blank', title: 'Forbidden', status: 403 }));
  await assert.rejects(
    x.publish(xPost('Same again'), duplicate.context),
    sendError((error) => {
      assert.equal(error.message, "X turned this down because it's the same as a recent post. Change a few words");
      assert.equal(error.retry, false);
      assert.equal(error.unsure, false);
    })
  );
  const busy = network(json(429, { title: 'Too Many Requests', detail: 'Too Many Requests', type: 'about:blank', status: 429 }));
  await assert.rejects(
    x.publish(xPost('Later'), busy.context),
    sendError((error) => {
      assert.equal(error.retry, true);
      assert.equal(error.unsure, false);
      assert.equal(error.signIn, false);
    })
  );
});

test('a lost answer to the X post itself is unsure; a lost upload just tries again', async (t) => {
  quiet(t);
  const lost = network(new TypeError('connection reset'));
  await assert.rejects(
    x.publish(xPost('Hello'), lost.context),
    sendError((error) => {
      assert.equal(error.unsure, true);
      assert.equal(error.retry, false);
    })
  );
  const upload = network(new TypeError('connection reset'));
  await assert.rejects(
    x.publish(xPost('Picture', { media: [picture('a.png')] }), upload.context),
    sendError((error) => {
      assert.equal(error.unsure, false);
      assert.equal(error.retry, true);
    })
  );
  assert.deepEqual(lines(upload.sent), ['POST https://api.x.com/2/media/upload'], 'the post was never asked for');
});

test('an X OAuth 2.0 token about to run out is refreshed first, saved, and used', async () => {
  const secrets: Record<string, string> = { accessToken: 'old', refreshToken: 'r1', accessExpiresAt: String(Date.now() + 30_000) };
  const net = network(json(200, { token_type: 'bearer', access_token: 'new', refresh_token: 'r2', expires_in: 7200 }), json(201, { data: { id: '1900' } }));
  await x.publish({ account: xAccount({ auth: 'oauth', userId: '42', clientId: 'client-1' }), secrets, kind: 'post', text: 'Fresh', media: [], settings: EVERYONE }, net.context);
  assert.deepEqual(lines(net.sent), ['POST https://api.x.com/2/oauth2/token', 'POST https://api.x.com/2/tweets']);
  assert.equal(net.sent[0].headers['content-type'], 'application/x-www-form-urlencoded');
  assert.equal(String(net.sent[0].body), 'grant_type=refresh_token&refresh_token=r1&client_id=client-1');
  assert.equal(net.sent[1].headers.authorization, 'Bearer new');
  assert.equal(net.saved.length, 1);
  assert.equal(net.saved[0].accessToken, 'new');
  assert.equal(net.saved[0].refreshToken, 'r2');
  assert.equal(secrets.refreshToken, 'r2', 'the same secrets serve the next call');
});

test("X's numbers: views, likes, replies, and reposts with quotes", async () => {
  const net = network(
    json(200, {
      data: [{ id: '1890', text: 'Hello X', created_at: '2026-11-20T10:00:00.000Z', attachments: { media_keys: ['3_1'] }, public_metrics: { impression_count: 900, like_count: 40, reply_count: 3, retweet_count: 5, quote_count: 2 } }],
      includes: { media: [{ media_key: '3_1', type: 'photo', url: 'https://pbs.twimg.com/media/1.jpg' }] },
    })
  );
  const [stat] = await x.stats!({ account: xAccount(), secrets: { ...KEYS }, posts: [{ remoteId: '1890' }] }, net.context);
  assert.match(net.sent[0].url, /^https:\/\/api\.x\.com\/2\/tweets\?ids=1890&tweet\.fields=created_at%2Cpublic_metrics%2Cattachments%2Cnote_tweet&/);
  assert.deepEqual(stat, {
    remoteId: '1890',
    url: 'https://x.com/maker/status/1890',
    text: 'Hello X',
    postedAt: Date.parse('2026-11-20T10:00:00.000Z'),
    thumb: 'https://pbs.twimg.com/media/1.jpg',
    views: 900,
    likes: 40,
    comments: 3,
    reposts: 7,
  });
});

test('connecting X with keys reads the account and keeps the keys as secrets', async () => {
  const net = network(
    json(200, { data: { id: '42', username: 'maker', name: 'Maker', profile_image_url: 'https://pbs.twimg.com/profile_images/1/me_normal.jpg', verified_type: 'blue', subscription_type: 'Premium' } })
  );
  const account = await connectXWithKeys({ apiKey: ' ck ', apiSecret: 'cs', accessToken: 'at', accessSecret: 'as' }, net.context);
  assert.equal(net.sent[0].url, 'https://api.x.com/2/users/me?user.fields=public_metrics%2Cprofile_image_url%2Cverified_type%2Csubscription_type');
  assert.deepEqual(account, {
    remoteId: '42',
    handle: 'maker',
    name: 'Maker',
    avatar: 'https://pbs.twimg.com/profile_images/1/me_400x400.jpg',
    details: { auth: 'keys', userId: '42' },
    secrets: KEYS,
    premium: true,
  });
});

test('LinkedIn little text: reserved characters get a backslash, hashtags stay hashtags', () => {
  assert.equal(
    escapeLittleText('Launch (beta) [v2] {new} <3 a > b @team | a~b snake_case *bold* C:\\path'),
    'Launch \\(beta\\) \\[v2\\] \\{new\\} \\<3 a \\> b \\@team \\| a\\~b snake\\_case \\*bold\\* C:\\\\path'
  );
  assert.equal(escapeLittleText('#launch day, #café and #1\n#next'), '#launch day, #café and #1\n#next');
  assert.equal(escapeLittleText('# of users, page#top, C#, #'), '\\# of users, page\\#top, C\\#, \\#');
  assert.equal(escapeLittleText('Plain words, nothing to escape.'), 'Plain words, nothing to escape.');
});

test('a LinkedIn text post: versioned headers, little text, the URN from x-restli-id', async () => {
  const net = network(new Response(null, { status: 201, headers: { 'x-restli-id': 'urn:li:share:7100000000000000000' } }));
  const published = await linkedin.publish(liPost('Ship it (today) #launch', [], 'CONNECTIONS'), net.context);
  assert.deepEqual(published, {
    remoteId: 'urn:li:share:7100000000000000000',
    remoteRef: 'urn:li:share:7100000000000000000',
    url: 'https://www.linkedin.com/feed/update/urn:li:share:7100000000000000000/',
  });
  assert.deepEqual(lines(net.sent), ['POST https://api.linkedin.com/rest/posts']);
  const [request] = net.sent;
  assert.match(LINKEDIN_VERSION, /^20\d\d(0[1-9]|1[0-2])$/);
  assert.equal(request.headers['linkedin-version'], LINKEDIN_VERSION);
  assert.equal(request.headers['x-restli-protocol-version'], '2.0.0');
  assert.equal(request.headers.authorization, 'Bearer li-token');
  assert.equal(request.headers['content-type'], 'application/json');
  assert.deepEqual(bodyOf(request), {
    author: 'urn:li:person:abc123',
    commentary: 'Ship it \\(today\\) #launch',
    visibility: 'CONNECTIONS',
    distribution: { feedDistribution: 'MAIN_FEED', targetEntities: [], thirdPartyDistributionChannels: [] },
    lifecycleState: 'PUBLISHED',
    isReshareDisabledByAuthor: false,
  });
});

test('LinkedIn pictures: each one initialized and put, then one multiImage post', async () => {
  const net = network(
    json(200, { value: { uploadUrlExpiresAt: 1, uploadUrl: 'https://www.linkedin.com/dms-uploads/A/uploaded-image/0', image: 'urn:li:image:A' } }),
    new Response(null, { status: 201 }),
    json(200, { value: { uploadUrlExpiresAt: 1, uploadUrl: 'https://www.linkedin.com/dms-uploads/B/uploaded-image/0', image: 'urn:li:image:B' } }),
    new Response(null, { status: 201 }),
    json(200, { value: { uploadUrlExpiresAt: 1, uploadUrl: 'https://www.linkedin.com/dms-uploads/C/uploaded-image/0', image: 'urn:li:image:C' } }),
    new Response(null, { status: 201 }),
    new Response(null, { status: 201, headers: { 'x-restli-id': 'urn:li:ugcPost:7200000000000000000' } })
  );
  const published = await linkedin.publish(liPost('Three screens', [picture('a.png', 'Home screen'), picture('b.png'), picture('c.png')]), net.context);
  assert.deepEqual(lines(net.sent), [
    'POST https://api.linkedin.com/rest/images?action=initializeUpload',
    'PUT https://www.linkedin.com/dms-uploads/A/uploaded-image/0',
    'POST https://api.linkedin.com/rest/images?action=initializeUpload',
    'PUT https://www.linkedin.com/dms-uploads/B/uploaded-image/0',
    'POST https://api.linkedin.com/rest/images?action=initializeUpload',
    'PUT https://www.linkedin.com/dms-uploads/C/uploaded-image/0',
    'POST https://api.linkedin.com/rest/posts',
  ]);
  assert.deepEqual(bodyOf(net.sent[0]), { initializeUploadRequest: { owner: 'urn:li:person:abc123' } });
  assert.equal(net.sent[0].headers['linkedin-version'], LINKEDIN_VERSION);
  assert.equal(net.sent[1].headers.authorization, 'Bearer li-token', "a picture's upload carries the token");
  assert.ok(net.sent[1].body instanceof Blob);
  assert.deepEqual(bodyOf(net.sent[6]).content, { multiImage: { images: [{ id: 'urn:li:image:A', altText: 'Home screen' }, { id: 'urn:li:image:B' }, { id: 'urn:li:image:C' }] } });
  assert.equal(published.remoteId, 'urn:li:ugcPost:7200000000000000000');

  const single = network(
    json(200, { value: { uploadUrl: 'https://www.linkedin.com/dms-uploads/D/uploaded-image/0', image: 'urn:li:image:D' } }),
    new Response(null, { status: 201 }),
    new Response(null, { status: 201, headers: { 'x-restli-id': 'urn:li:share:73' } })
  );
  await linkedin.publish(liPost('One screen', [picture('d.png')]), single.context);
  assert.deepEqual(bodyOf(single.sent[2]).content, { media: { id: 'urn:li:image:D' } }, 'one picture is a plain media post');
});

test('a LinkedIn video goes up in its parts, is finalized with their ETags, then posted', async () => {
  const size = 6 * 1024 * 1024;
  const net = network(
    json(200, {
      value: {
        video: 'urn:li:video:V1',
        uploadToken: '',
        uploadUrlsExpireAt: 1,
        uploadInstructions: [
          { uploadUrl: 'https://www.linkedin.com/dms-uploads/V1/part1', firstByte: 0, lastByte: 4194303 },
          { uploadUrl: 'https://www.linkedin.com/dms-uploads/V1/part2', firstByte: 4194304, lastByte: size - 1 },
        ],
      },
    }),
    new Response(null, { status: 200, headers: { etag: '"etag-one"' } }),
    new Response(null, { status: 200, headers: { etag: '/ambry-video/signedId/two.bin' } }),
    new Response(null, { status: 200 }),
    json(200, { id: 'urn:li:video:V1', status: 'AVAILABLE' }),
    new Response(null, { status: 201, headers: { 'x-restli-id': 'urn:li:ugcPost:74' } })
  );
  await linkedin.publish(liPost('Watch', [video(size)]), net.context);
  assert.deepEqual(lines(net.sent), [
    'POST https://api.linkedin.com/rest/videos?action=initializeUpload',
    'PUT https://www.linkedin.com/dms-uploads/V1/part1',
    'PUT https://www.linkedin.com/dms-uploads/V1/part2',
    'POST https://api.linkedin.com/rest/videos?action=finalizeUpload',
    'GET https://api.linkedin.com/rest/videos/urn%3Ali%3Avideo%3AV1',
    'POST https://api.linkedin.com/rest/posts',
  ]);
  assert.deepEqual(bodyOf(net.sent[0]), { initializeUploadRequest: { owner: 'urn:li:person:abc123', fileSizeBytes: size, uploadCaptions: false, uploadThumbnail: false } });
  assert.equal(net.sent[1].headers.authorization, undefined, "a video's parts go without the token");
  assert.deepEqual(
    [net.sent[1].body, net.sent[2].body].map((part) => (part as Blob).size),
    [4194304, size - 4194304]
  );
  assert.deepEqual(bodyOf(net.sent[3]), { finalizeUploadRequest: { video: 'urn:li:video:V1', uploadToken: '', uploadedPartIds: ['etag-one', '/ambry-video/signedId/two.bin'] } });
  assert.deepEqual(bodyOf(net.sent[5]).content, { media: { id: 'urn:li:video:V1' } });
});

test('a LinkedIn follow-up is a plain-text comment on the post', async () => {
  const commentUrn = 'urn:li:comment:(urn:li:share:71,7102986562019213313)';
  const net = network(json(201, { id: '7102986562019213313', commentUrn, object: 'urn:li:share:71' }, { 'x-restli-id': '7102986562019213313' }));
  const root = { remoteId: 'urn:li:share:71', remoteRef: 'urn:li:share:71', url: 'https://www.linkedin.com/feed/update/urn:li:share:71/' };
  const sent = await linkedin.reply!(
    { account: liAccount(), secrets: { accessToken: 'li-token' }, root, parent: { remoteId: 'urn:li:comment:(urn:li:share:71,1)' }, text: 'More (details) here', media: [picture('x.png')] },
    net.context
  );
  assert.deepEqual(lines(net.sent), ['POST https://api.linkedin.com/rest/socialActions/urn%3Ali%3Ashare%3A71/comments'], 'words only: no picture goes up');
  assert.equal(net.sent[0].headers['linkedin-version'], LINKEDIN_VERSION);
  assert.deepEqual(bodyOf(net.sent[0]), { actor: 'urn:li:person:abc123', object: 'urn:li:share:71', message: { text: 'More (details) here' } });
  assert.deepEqual(sent, { remoteId: commentUrn, url: 'https://www.linkedin.com/feed/update/urn:li:share:71/' });
});

test('connecting LinkedIn with a token reads userinfo and posts as urn:li:person:<sub>', async () => {
  const net = network(json(200, { sub: 'abc123', name: 'Ada Lovelace', given_name: 'Ada', family_name: 'Lovelace', picture: 'https://media.licdn.com/ada.jpg' }));
  const before = Date.now();
  const account = (await connectLinkedInWithToken({ token: 'Bearer li-token ' }, net.context)) as ConnectedAccount;
  assert.deepEqual(lines(net.sent), ['GET https://api.linkedin.com/v2/userinfo']);
  assert.equal(net.sent[0].headers.authorization, 'Bearer li-token');
  assert.equal(account.remoteId, 'abc123');
  assert.equal(account.name, 'Ada Lovelace');
  assert.deepEqual(account.details, { auth: 'token', person: 'urn:li:person:abc123' });
  assert.deepEqual(account.secrets, { accessToken: 'li-token' });
  assert.ok(account.expiresAt! >= before + 60 * 86_400_000 && account.expiresAt! <= Date.now() + 60 * 86_400_000, 'taken as 60 days from now');
});

test('connecting LinkedIn Pages makes one account for each Page you may post for, posting as the organization', async () => {
  const net = network(
    json(200, { sub: 'abc123', name: 'Ada Lovelace' }),
    json(200, {
      elements: [
        { role: 'ADMINISTRATOR', state: 'APPROVED', organization: 'urn:li:organization:111' },
        { role: 'CONTENT_ADMINISTRATOR', state: 'APPROVED', organizationTarget: 'urn:li:organization:222' },
        { role: 'ANALYST', state: 'APPROVED', organization: 'urn:li:organization:333' },
        { role: 'ADMINISTRATOR', state: 'REQUESTED', organization: 'urn:li:organization:444' },
      ],
    }),
    json(200, { localizedName: 'Pebble Notes', vanityName: 'pebble-notes' }),
    // The admin lookup refused for the second Page: its name comes from the public lookup.
    json(403, { message: 'Not enough permissions to access: organizations.GET.20261101', status: 403 }),
    json(200, { results: { '222': { localizedName: 'Second Studio' } } })
  );
  const pages = (await connectLinkedInWithToken({ token: 'li-token', target: 'page' }, net.context)) as ConnectedAccount[];
  assert.deepEqual(lines(net.sent), [
    'GET https://api.linkedin.com/v2/userinfo',
    'GET https://api.linkedin.com/rest/organizationAcls?q=roleAssignee&state=APPROVED&count=100',
    'GET https://api.linkedin.com/rest/organizations/111',
    'GET https://api.linkedin.com/rest/organizations/222',
    'GET https://api.linkedin.com/rest/organizationsLookup?ids=List(222)',
  ]);
  assert.equal(net.sent[1].headers['linkedin-version'], LINKEDIN_VERSION);
  assert.deepEqual(
    pages.map((page) => [page.remoteId, page.name, page.handle, page.details.organization, page.details.person]),
    [
      ['111', 'Pebble Notes', 'pebble-notes', 'urn:li:organization:111', 'urn:li:person:abc123'],
      ['222', 'Second Studio', 'Second Studio', 'urn:li:organization:222', 'urn:li:person:abc123'],
    ]
  );
});

test('a LinkedIn Page account posts and comments as the organization', async () => {
  const page: SocialAccount = { ...liAccount(), id: 'li-page', remoteId: '111', details: { auth: 'token', person: 'urn:li:person:abc123', organization: 'urn:li:organization:111' } };
  const posted = network(new Response(null, { status: 201, headers: { 'x-restli-id': 'urn:li:share:72' } }));
  await linkedin.publish({ ...liPost('From the Page'), account: page }, posted.context);
  assert.equal(bodyOf(posted.sent[0]).author, 'urn:li:organization:111');
  const commented = network(json(201, { commentUrn: 'urn:li:comment:(urn:li:share:72,9)' }));
  const root = { remoteId: 'urn:li:share:72', remoteRef: 'urn:li:share:72' };
  await linkedin.reply!({ account: page, secrets: { accessToken: 'li-token' }, root, parent: root, text: 'And a comment', media: [] }, commented.context);
  assert.equal(bodyOf(commented.sent[0]).actor, 'urn:li:organization:111');
});

test('connecting LinkedIn Pages says plainly when LinkedIn refuses the list, or when there is no Page to post for', async (t) => {
  quiet(t);
  const refused = network(json(200, { sub: 'abc123', name: 'Ada' }), json(403, { message: 'Not enough permissions to access: organizationAcls.FINDER-roleAssignee', status: 403 }));
  await assert.rejects(
    connectLinkedInWithToken({ token: 'li-token', target: 'page' }, refused.context),
    sendError((error) => assert.match(error.message, /needs the Community Management API/))
  );
  const none = network(json(200, { sub: 'abc123', name: 'Ada' }), json(200, { elements: [{ role: 'ANALYST', state: 'APPROVED', organization: 'urn:li:organization:9' }] }));
  await assert.rejects(
    connectLinkedInWithToken({ token: 'li-token', target: 'page' }, none.context),
    sendError((error) => assert.match(error.message, /don't manage a Page you can post for/))
  );
});

test('a 401 asks for the account to be connected again', async (t) => {
  quiet(t);
  const revoked = network(json(401, { serviceErrorCode: 65601, message: 'The token used in the request has been revoked by the user', status: 401 }));
  await assert.rejects(
    linkedin.publish(liPost('Hi'), revoked.context),
    sendError((error) => {
      assert.equal(error.signIn, true);
      assert.equal(error.retry, false);
    })
  );
  const keys = network(json(401, { title: 'Unauthorized', type: 'about:blank', status: 401, detail: 'Unauthorized' }));
  await assert.rejects(
    x.publish(xPost('Hi'), keys.context),
    sendError((error) => assert.equal(error.signIn, true))
  );
  // OAuth 2.0: the token is turned down, then so is the refresh.
  const oauth = network(json(401, { title: 'Unauthorized', type: 'about:blank', status: 401, detail: 'Unauthorized' }), json(400, { error: 'invalid_request', error_description: 'Value passed for the token was invalid.' }));
  const secrets = { accessToken: 'stale', refreshToken: 'r1', accessExpiresAt: String(Date.now() + 3_600_000) };
  await assert.rejects(
    x.publish({ account: xAccount({ auth: 'oauth', userId: '42', clientId: 'client-1' }), secrets, kind: 'post', text: 'Hi', media: [], settings: EVERYONE }, oauth.context),
    sendError((error) => {
      assert.equal(error.signIn, true);
      assert.equal(error.message, 'X needs you to connect the account again');
    })
  );
  assert.deepEqual(lines(oauth.sent), ['POST https://api.x.com/2/tweets', 'POST https://api.x.com/2/oauth2/token'], 'one refresh, and the post is not sent again');
});
