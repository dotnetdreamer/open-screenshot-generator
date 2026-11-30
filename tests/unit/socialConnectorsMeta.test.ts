// Social: the Facebook, Instagram and Threads connectors against a fake Graph
// API. Each test queues Meta's answers, runs one flow and checks the calls
// the connector made: hosts and API version, form fields, the upload
// headers, container polling, renewed tokens, and how a turned-down token or
// a lost answer comes back.

import { mock, test } from 'node:test';
import assert from 'node:assert/strict';
import { connectFacebookWithToken, facebook, hostPictureOnPage } from '@/lib/social/connectors/facebook';
import { connectInstagramWithToken, instagram } from '@/lib/social/connectors/instagram';
import { threads } from '@/lib/social/connectors/threads';
import { SocialSendError, type ConnectorContext, type PublishRequest, type UploadFile } from '@/lib/social/connectors/types';
import type { NetworkId, SocialAccount } from '@/lib/social/types';

// readJson logs every failed answer, and these tests give plenty on purpose.
mock.method(console, 'error', () => {});

const DAY = 86_400_000;

interface Call {
  method: string;
  url: string;
  headers: Record<string, string>;
  body: unknown;
}

/** A fetch that records each call and answers from a queue: a Response, or an Error for an answer that never came. */
function network(answers: Array<Response | Error>) {
  const calls: Call[] = [];
  const saved: Array<Record<string, string>> = [];
  const context: ConnectorContext = {
    fetch: (async (input: RequestInfo | URL, init: RequestInit = {}) => {
      const method = init.method ?? 'GET';
      calls.push({ method, url: String(input), headers: Object.fromEntries(new Headers(init.headers).entries()), body: init.body });
      const answer = answers.shift();
      if (!answer) throw new Error(`Nothing queued for ${method} ${String(input)}`);
      if (answer instanceof Error) throw answer;
      return answer;
    }) as typeof fetch,
    saveSecrets: async (values) => {
      saved.push(values);
    },
  };
  return { context, calls, saved };
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

function graphError(code: number, message: string, extra: Record<string, unknown> = {}, status = 400): Response {
  return json({ error: { message, type: 'OAuthException', code, ...extra } }, status);
}

/** A form field of a call's body, '[file]' for a file part. */
function field(call: Call, name: string): string | null {
  const body = call.body;
  if (!(body instanceof URLSearchParams || body instanceof FormData)) return null;
  const value = body.get(name);
  return value === null || typeof value === 'string' ? value : '[file]';
}

function query(call: Call, name: string): string | null {
  return new URL(call.url).searchParams.get(name);
}

function address(call: Call): string {
  const url = new URL(call.url);
  return `${url.origin}${url.pathname}`;
}

function account(id: NetworkId, details: Record<string, string>, extra: Partial<SocialAccount> = {}): SocialAccount {
  return { id: `${id}-1`, workspaceId: 'w', network: id, remoteId: details.pageId ?? details.igUserId ?? details.userId ?? '1', handle: 'me', name: 'Me', details, status: 'ok', connectedAt: Date.now(), ...extra };
}

function picture(name: string, url?: string, extra: Partial<UploadFile> = {}): UploadFile {
  return { blob: new Blob([new Uint8Array([1, 2, 3])], { type: 'image/jpeg' }), type: 'image/jpeg', name, kind: 'image', width: 1080, height: 1350, url, ...extra };
}

function clip(extra: Partial<UploadFile> = {}): UploadFile {
  return { blob: new Blob([new Uint8Array([1, 2, 3, 4, 5])], { type: 'video/mp4' }), type: 'video/mp4', name: 'clip.mp4', kind: 'video', width: 1080, height: 1920, duration: 12_000, ...extra };
}

const page = account('facebook', { pageId: 'p1' });
const pageSecrets = { pageToken: 'PAGE-TOKEN' };
const igLogin = account('instagram', { login: 'instagram', igUserId: '1784' });
const igPage = account('instagram', { login: 'facebook', igUserId: '1784', pageId: 'p1' });
const igSecrets = { accessToken: 'IG-TOKEN' };
const threadsAccount = account('threads', { userId: 'u1' });

function fbPost(extra: Partial<PublishRequest> = {}): PublishRequest {
  return { account: page, secrets: pageSecrets, kind: 'post', text: 'Hello', media: [], settings: {}, ...extra };
}

function igPost(extra: Partial<PublishRequest> = {}): PublishRequest {
  return { account: igLogin, secrets: igSecrets, kind: 'post', text: 'Caption', media: [], settings: { shareToFeed: true, collaborators: [] }, ...extra };
}

function threadsPost(extra: Partial<PublishRequest> = {}): PublishRequest {
  return { account: threadsAccount, secrets: { accessToken: 'TH-TOKEN' }, kind: 'post', text: 'Hello Threads', media: [], settings: { topic: '', replyControl: 'everyone' }, ...extra };
}

const jpeg = () => picture('a.jpg', 'https://cdn.example/a.jpg');

test('Facebook: a User token connects each Page it can post to, with the Page token as the secret', async () => {
  const { context, calls } = network([
    json({
      data: [
        { id: 'p1', name: 'Hoppi', username: 'hoppiapp', category: 'App page', access_token: 'PT1', tasks: ['CREATE_CONTENT', 'MANAGE'], picture: { data: { url: 'https://example.com/p1.jpg' } } },
        { id: 'p2', name: 'Roamo', access_token: 'PT2', tasks: ['CREATE_CONTENT'] },
        { id: 'p3', name: 'Read only', access_token: 'PT3', tasks: ['ANALYZE'] },
      ],
      paging: { cursors: { after: 'end' } },
    }),
    json({ data: { expires_at: 0, is_valid: true } }),
  ]);
  const accounts = await connectFacebookWithToken({ token: ' USER-TOKEN ' }, context);
  assert.equal(address(calls[0]), 'https://graph.facebook.com/v27.0/me/accounts');
  assert.equal(calls[0].headers.authorization, 'Bearer USER-TOKEN');
  assert.ok(query(calls[0], 'fields')?.includes('access_token'));
  assert.deepEqual(
    accounts.map((connected) => [connected.remoteId, connected.handle, connected.name, connected.secrets.pageToken]),
    [
      ['p1', 'hoppiapp', 'Hoppi', 'PT1'],
      ['p2', 'p2', 'Roamo', 'PT2'],
    ],
    'a Page without CREATE_CONTENT is left out'
  );
  assert.deepEqual(accounts[0].details, { pageId: 'p1', category: 'App page' });
  assert.equal(accounts[0].avatar, 'https://example.com/p1.jpg');
  assert.equal(accounts[0].expiresAt, undefined, 'a Page token from a long-lived User token never runs out');
  assert.equal(address(calls[1]), 'https://graph.facebook.com/v27.0/debug_token');
  assert.equal(query(calls[1], 'input_token'), 'PT1', 'the debugger looks at a Page token, asked by the User token');
  assert.equal(calls[1].headers.authorization, 'Bearer USER-TOKEN');

  const soon = Math.floor(Date.now() / 1000) + 3600;
  const short = network([json({ data: [{ id: 'p1', name: 'Hoppi', access_token: 'PT1' }] }), json({ data: { expires_at: soon, is_valid: true } })]);
  const [shortLived] = await connectFacebookWithToken({ token: 'USER-TOKEN' }, short.context);
  assert.equal(shortLived.expiresAt, soon * 1000, 'a short-lived Page token keeps its expiry');
});

test('Facebook: a Page token connects that one Page', async () => {
  const { context, calls } = network([
    graphError(100, '(#100) Tried accessing nonexisting field (accounts) on node type (Page)'),
    json({ id: 'p9', name: 'Solo', category: 'Brand' }),
    graphError(100, '(#100) You must provide an app access token, or a user access token that is an owner or developer of the app'),
  ]);
  const accounts = await connectFacebookWithToken({ token: 'PAGE-TOKEN' }, context);
  assert.equal(address(calls[1]), 'https://graph.facebook.com/v27.0/me');
  assert.deepEqual(
    accounts.map((connected) => [connected.remoteId, connected.handle, connected.name, connected.secrets.pageToken, connected.expiresAt]),
    [['p9', 'p9', 'Solo', 'PAGE-TOKEN', undefined]]
  );

  const none = network([json({ data: [] })]);
  await assert.rejects(connectFacebookWithToken({ token: 'USER-TOKEN' }, none.context), {
    message: "Facebook didn't list any Page this token can post to. Make a new token and pick your Page when Facebook asks",
  });
});

test('Facebook: words alone go to the Page feed', async () => {
  const { context, calls } = network([json({ id: 'p1_42' })]);
  const published = await facebook.publish(fbPost(), context);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].method, 'POST');
  assert.equal(calls[0].url, 'https://graph.facebook.com/v27.0/p1/feed');
  assert.equal(calls[0].headers.authorization, 'Bearer PAGE-TOKEN');
  assert.equal(field(calls[0], 'message'), 'Hello');
  assert.deepEqual(published, { remoteId: 'p1_42', url: 'https://www.facebook.com/p1_42' });
});

test('Facebook: pictures upload unpublished, then one post attaches them all', async () => {
  const { context, calls } = network([json({ id: 'ph1' }), json({ id: 'ph2' }), json({ id: 'p1_7' })]);
  const published = await facebook.publish(fbPost({ text: 'Two shots', media: [picture('a.jpg', undefined, { alt: 'The home screen' }), picture('b.jpg')] }), context);
  assert.deepEqual(
    calls.map((call) => `${call.method} ${call.url}`),
    ['POST https://graph.facebook.com/v27.0/p1/photos', 'POST https://graph.facebook.com/v27.0/p1/photos', 'POST https://graph.facebook.com/v27.0/p1/feed']
  );
  for (const upload of calls.slice(0, 2)) {
    assert.ok(upload.body instanceof FormData, 'pictures go up as multipart');
    assert.equal(field(upload, 'published'), 'false');
    assert.ok((upload.body as FormData).get('source') instanceof Blob, 'the bytes go as source');
  }
  assert.equal(field(calls[0], 'alt_text_custom'), 'The home screen');
  assert.equal(field(calls[2], 'message'), 'Two shots');
  assert.equal(field(calls[2], 'attached_media[0]'), '{"media_fbid":"ph1"}');
  assert.equal(field(calls[2], 'attached_media[1]'), '{"media_fbid":"ph2"}');
  assert.equal(published.remoteId, 'p1_7');
});

test('Facebook: hostPictureOnPage puts the picture on the Page unpublished and gives the biggest copy', async () => {
  const { context, calls } = network([
    json({ id: 'ph5' }),
    json({
      images: [
        { width: 320, height: 400, source: 'https://scontent.example/small.jpg' },
        { width: 1080, height: 1350, source: 'https://scontent.example/big.jpg' },
        { width: 720, height: 900, source: 'https://scontent.example/mid.jpg' },
      ],
    }),
  ]);
  const url = await hostPictureOnPage(page, pageSecrets, picture('shot.jpg'), context);
  assert.equal(url, 'https://scontent.example/big.jpg');
  assert.equal(calls[0].url, 'https://graph.facebook.com/v27.0/p1/photos');
  assert.equal(field(calls[0], 'published'), 'false');
  assert.equal(address(calls[1]), 'https://graph.facebook.com/v27.0/ph5');
  assert.equal(query(calls[1], 'fields'), 'images');
});

test('Instagram: an Instagram token connects on graph.instagram.com, a Facebook token through its linked Page', async () => {
  const own = network([json({ user_id: '17841', id: 'app-scoped', username: 'hoppi', name: 'Hoppi', profile_picture_url: 'https://example.com/me.jpg', followers_count: 10, account_type: 'Business' })]);
  const [direct] = await connectInstagramWithToken({ token: 'IGAA-TOKEN' }, own.context);
  assert.equal(address(own.calls[0]), 'https://graph.instagram.com/v27.0/me');
  assert.equal(query(own.calls[0], 'fields'), 'user_id,username,name,profile_picture_url,followers_count,account_type');
  assert.deepEqual([direct.remoteId, direct.handle, direct.details, direct.secrets], ['17841', 'hoppi', { login: 'instagram', igUserId: '17841' }, { accessToken: 'IGAA-TOKEN' }]);

  const linked = network([
    json({ data: [{ id: 'p1', name: 'Hoppi', access_token: 'PT1', instagram_business_account: { id: '17842', username: 'hoppi.biz' } }, { id: 'p2', name: 'No Instagram', access_token: 'PT2' }] }),
    json({ data: { expires_at: 0 } }),
  ]);
  const accounts = await connectInstagramWithToken({ token: 'EAAB-USER' }, linked.context);
  assert.equal(address(linked.calls[0]), 'https://graph.facebook.com/v27.0/me/accounts');
  assert.deepEqual(
    accounts.map((connected) => [connected.remoteId, connected.handle, connected.details, connected.secrets]),
    [['17842', 'hoppi.biz', { login: 'facebook', igUserId: '17842', pageId: 'p1' }, { accessToken: 'PT1' }]]
  );
});

test('Instagram: a feed picture makes a container from its web address, waits for it, then publishes', async () => {
  const { context, calls } = network([json({ id: 'c1' }), json({ status_code: 'FINISHED', id: 'c1' }), json({ id: 'm1' }), json({ permalink: 'https://www.instagram.com/p/abc/', id: 'm1' })]);
  const published = await instagram.publish(
    igPost({ media: [picture('a.jpg', 'https://cdn.example/a.jpg', { alt: 'A phone' })], settings: { shareToFeed: true, collaborators: ['@friend', ' other ', ''] } }),
    context
  );
  assert.equal(calls[0].method, 'POST');
  assert.equal(calls[0].url, 'https://graph.instagram.com/v27.0/me/media');
  assert.equal(calls[0].headers.authorization, 'Bearer IG-TOKEN');
  assert.equal(field(calls[0], 'image_url'), 'https://cdn.example/a.jpg');
  assert.equal(field(calls[0], 'caption'), 'Caption');
  assert.equal(field(calls[0], 'alt_text'), 'A phone');
  assert.equal(field(calls[0], 'collaborators'), '["friend","other"]');
  assert.equal(field(calls[0], 'media_type'), null, 'a feed picture has no media_type');
  assert.equal(address(calls[1]), 'https://graph.instagram.com/v27.0/c1');
  assert.equal(query(calls[1], 'fields'), 'status_code,status');
  assert.equal(calls[2].url, 'https://graph.instagram.com/v27.0/me/media_publish');
  assert.equal(field(calls[2], 'creation_id'), 'c1');
  assert.equal(address(calls[3]), 'https://graph.instagram.com/v27.0/m1');
  assert.deepEqual(published, { remoteId: 'm1', url: 'https://www.instagram.com/p/abc/' });
});

test('Instagram: a carousel makes a container per picture, then one for the carousel with the caption', async () => {
  const { context, calls } = network([json({ id: 'k1' }), json({ id: 'k2' }), json({ id: 'c9' }), json({ status_code: 'FINISHED' }), json({ id: 'm9' }), json({ permalink: 'https://www.instagram.com/p/xyz/' })]);
  const published = await instagram.publish(igPost({ media: [picture('a.jpg', 'https://cdn.example/a.jpg'), picture('b.jpg', 'https://cdn.example/b.jpg')] }), context);
  for (const [index, child] of calls.slice(0, 2).entries()) {
    assert.equal(child.url, 'https://graph.instagram.com/v27.0/me/media');
    assert.equal(field(child, 'is_carousel_item'), 'true');
    assert.equal(field(child, 'image_url'), `https://cdn.example/${['a', 'b'][index]}.jpg`);
    assert.equal(field(child, 'caption'), null, 'the caption goes on the carousel, not its items');
  }
  assert.equal(field(calls[2], 'media_type'), 'CAROUSEL');
  assert.equal(field(calls[2], 'children'), 'k1,k2');
  assert.equal(field(calls[2], 'caption'), 'Caption');
  assert.equal(address(calls[3]), 'https://graph.instagram.com/v27.0/c9', 'the carousel is the container waited on');
  assert.equal(field(calls[4], 'creation_id'), 'c9');
  assert.equal(published.remoteId, 'm9');
});

test('Instagram: a Reel through a Page sends its bytes to rupload with the documented headers', async () => {
  const { context, calls } = network([
    json({ id: 'r1', uri: 'https://rupload.facebook.com/ig-api-upload/v27.0/r1' }),
    json({ success: true, message: 'Upload successful.' }),
    json({ status_code: 'FINISHED' }),
    json({ id: 'm3' }),
    json({ permalink: 'https://www.instagram.com/reel/r1/' }),
  ]);
  const video = clip({ coverAt: 1500 });
  const published = await instagram.publish(igPost({ account: igPage, secrets: { accessToken: 'PAGE-TOKEN' }, media: [video], settings: { shareToFeed: false, collaborators: ['pal'] } }), context);
  assert.equal(calls[0].url, 'https://graph.facebook.com/v27.0/1784/media');
  assert.equal(field(calls[0], 'media_type'), 'REELS');
  assert.equal(field(calls[0], 'upload_type'), 'resumable');
  assert.equal(field(calls[0], 'share_to_feed'), 'false');
  assert.equal(field(calls[0], 'thumb_offset'), '1500');
  assert.equal(field(calls[0], 'collaborators'), '["pal"]');
  assert.equal(field(calls[0], 'video_url'), null, 'the bytes are uploaded, not fetched');
  const upload = calls[1];
  assert.equal(upload.method, 'POST');
  assert.equal(upload.url, 'https://rupload.facebook.com/ig-api-upload/v27.0/r1');
  assert.equal(upload.headers.authorization, 'OAuth PAGE-TOKEN');
  assert.equal(upload.headers.offset, '0');
  assert.equal(upload.headers.file_size, '5');
  assert.equal(upload.body, video.blob, 'the file itself is the body');
  assert.equal(address(calls[2]), 'https://graph.facebook.com/v27.0/r1');
  assert.equal(calls[3].url, 'https://graph.facebook.com/v27.0/1784/media_publish');
  assert.equal(field(calls[3], 'creation_id'), 'r1');
  assert.equal(published.remoteId, 'm3');
});

test('Instagram: the container is asked again until FINISHED, and ERROR stops with a plain sentence', async () => {
  const waiting = network([json({ id: 'c2' }), json({ status_code: 'IN_PROGRESS' }), json({ status_code: 'FINISHED' }), json({ id: 'm2' }), json({ permalink: 'https://www.instagram.com/p/c2/' })]);
  await instagram.publish(igPost({ media: [jpeg()] }), waiting.context);
  assert.deepEqual(
    waiting.calls.map((call) => `${call.method} ${new URL(call.url).pathname}`),
    ['POST /v27.0/me/media', 'GET /v27.0/c2', 'GET /v27.0/c2', 'POST /v27.0/me/media_publish', 'GET /v27.0/m2']
  );

  const broken = network([json({ id: 'c3' }), json({ status_code: 'ERROR', status: 'Error: 2207009' })]);
  await assert.rejects(instagram.publish(igPost({ media: [jpeg()] }), broken.context), (error: unknown) => {
    assert.ok(error instanceof SocialSendError);
    assert.equal(error.message, 'Instagram takes pictures from 4:5 tall to 1.91:1 wide. Crop the picture to fit');
    assert.equal(error.retry, false);
    return true;
  });
  assert.equal(broken.calls.length, 2, 'nothing is published');

  const unknown = network([json({ id: 'c4' }), json({ status_code: 'ERROR', status: 'Error' })]);
  await assert.rejects(instagram.publish(igPost({ media: [jpeg()] }), unknown.context), { message: "Instagram couldn't use the picture", retry: false });

  const expired = network([json({ id: 'c5' }), json({ status_code: 'EXPIRED' })]);
  await assert.rejects(instagram.publish(igPost({ media: [jpeg()] }), expired.context), { retry: true });
});

test('Instagram and Threads: media without a web address stops before anything is sent', async () => {
  const picturePost = network([]);
  await assert.rejects(instagram.publish(igPost({ media: [jpeg(), picture('b.jpg')] }), picturePost.context), {
    message: 'Instagram only takes pictures from a web address. Set that up in Settings under Picture links',
  });
  assert.equal(picturePost.calls.length, 0, 'no carousel item is made first');

  const videoPost = network([]);
  await assert.rejects(instagram.publish(igPost({ media: [clip()] }), videoPost.context), {
    message: 'With an Instagram token, Instagram only takes videos from a web address. Set that up in Settings under Picture links, or connect Instagram through a Facebook Page',
  });
  assert.equal(videoPost.calls.length, 0);

  const threadsPicture = network([]);
  await assert.rejects(threads.publish(threadsPost({ media: [picture('a.jpg')] }), threadsPicture.context), {
    message: 'Threads only takes pictures from a web address. Set that up in Settings under Picture links',
  });
  assert.equal(threadsPicture.calls.length, 0);
});

test('Threads: a text post carries its topic and who can reply, then goes out once FINISHED', async () => {
  const { context, calls } = network([json({ id: 't1' }), json({ status: 'FINISHED', id: 't1' }), json({ id: 'tp1' }), json({ permalink: 'https://www.threads.com/@hoppi/post/abc', id: 'tp1' })]);
  const published = await threads.publish(threadsPost({ settings: { topic: ' #Design ', replyControl: 'accounts_you_follow' } }), context);
  assert.equal(calls[0].method, 'POST');
  assert.equal(calls[0].url, 'https://graph.threads.com/v1.0/u1/threads');
  assert.equal(field(calls[0], 'media_type'), 'TEXT');
  assert.equal(field(calls[0], 'text'), 'Hello Threads');
  assert.equal(field(calls[0], 'topic_tag'), 'Design', 'sent without the #');
  assert.equal(field(calls[0], 'reply_control'), 'accounts_you_follow');
  assert.equal(field(calls[0], 'access_token'), 'TH-TOKEN');
  assert.equal(address(calls[1]), 'https://graph.threads.com/v1.0/t1');
  assert.equal(query(calls[1], 'fields'), 'status,error_message');
  assert.equal(calls[2].url, 'https://graph.threads.com/v1.0/u1/threads_publish');
  assert.equal(field(calls[2], 'creation_id'), 't1');
  assert.deepEqual(published, { remoteId: 'tp1', url: 'https://www.threads.com/@hoppi/post/abc' });
});

test('Instagram and Threads renew a long-lived token once it is a day old, and keep the new one', async () => {
  const old = { connectedAt: Date.now() - 2 * DAY };
  const before = Date.now();
  const ig = network([json({ access_token: 'IG-NEW', token_type: 'bearer', expires_in: 5_183_944 })]);
  const renewed = await instagram.refresh!({ account: { ...igLogin, ...old }, secrets: { accessToken: 'IG-OLD' } }, ig.context);
  assert.equal(address(ig.calls[0]), 'https://graph.instagram.com/refresh_access_token');
  assert.equal(query(ig.calls[0], 'grant_type'), 'ig_refresh_token');
  assert.equal(query(ig.calls[0], 'access_token'), 'IG-OLD');
  assert.deepEqual(ig.saved, [{ accessToken: 'IG-NEW' }]);
  assert.deepEqual(renewed?.secrets, { accessToken: 'IG-NEW' });
  assert.ok(renewed?.expiresAt && renewed.expiresAt >= before + 5_183_944_000 && renewed.expiresAt <= Date.now() + 5_183_944_000);

  const th = network([json({ access_token: 'TH-NEW', token_type: 'bearer', expires_in: 5_183_944 })]);
  const fresh = await threads.refresh!({ account: { ...threadsAccount, ...old }, secrets: { accessToken: 'TH-OLD' } }, th.context);
  assert.equal(address(th.calls[0]), 'https://graph.threads.com/refresh_access_token');
  assert.equal(query(th.calls[0], 'grant_type'), 'th_refresh_token');
  assert.equal(query(th.calls[0], 'access_token'), 'TH-OLD');
  assert.deepEqual(th.saved, [{ accessToken: 'TH-NEW' }]);
  assert.equal(fresh?.secrets.accessToken, 'TH-NEW');

  const idle = network([]);
  assert.equal(await instagram.refresh!({ account: igLogin, secrets: igSecrets }, idle.context), null, 'connected today: too new to renew');
  assert.equal(await instagram.refresh!({ account: { ...igPage, ...old }, secrets: igSecrets }, idle.context), null, 'a Page token is not renewed');
  assert.equal(
    await threads.refresh!({ account: { ...threadsAccount, ...old, expiresAt: Date.now() + 58 * DAY }, secrets: { accessToken: 'TH' } }, idle.context),
    null,
    'renewed less than a week ago'
  );
  assert.equal(idle.calls.length, 0);
});

test('Graph error 190 means a new token, not another try', async () => {
  const expired = network([graphError(190, 'Error validating access token: Session has expired on Friday, 27-Nov-26.', { error_subcode: 463 })]);
  await assert.rejects(facebook.publish(fbPost(), expired.context), (error: unknown) => {
    assert.ok(error instanceof SocialSendError);
    assert.equal(error.signIn, true);
    assert.equal(error.retry, false);
    assert.equal(error.message, 'The Facebook token has run out. Make a new token and connect the account again');
    return true;
  });

  const invalid = network([graphError(190, 'Invalid OAuth access token - Cannot parse access token')]);
  await assert.rejects(instagram.publish(igPost({ media: [jpeg()] }), invalid.context), {
    signIn: true,
    message: 'Instagram turned the token down. Make a new token and connect the account again',
  });
});

test('a lost answer to the call that posts is unsure; a lost answer before it is tried again', async () => {
  const feed = network([new TypeError('connection reset')]);
  await assert.rejects(facebook.publish(fbPost(), feed.context), { unsure: true, retry: false });

  const ig = network([json({ id: 'c5' }), json({ status_code: 'FINISHED' }), new TypeError('timed out')]);
  await assert.rejects(instagram.publish(igPost({ media: [jpeg()] }), ig.context), { unsure: true, retry: false });
  assert.equal(ig.calls[2].url, 'https://graph.instagram.com/v27.0/me/media_publish');

  const early = network([new TypeError('timed out')]);
  await assert.rejects(instagram.publish(igPost({ media: [jpeg()] }), early.context), { unsure: false, retry: true });

  const th = network([json({ id: 't5' }), json({ status: 'FINISHED' }), new TypeError('timed out')]);
  await assert.rejects(threads.publish(threadsPost(), th.context), { unsure: true, retry: false });
});

test("Threads and Instagram: after a publish error, a status that isn't there or doesn't say 'not posted' is unsure", async () => {
  const gateway = () => graphError(2, 'Bad gateway', { is_transient: true }, 502);
  // The outside audit's probe: a 502 to the publish call, then a status answer with no status in it.
  const blank = network([json({ id: 't9' }), json({ status: 'FINISHED', id: 't9' }), gateway(), json({ id: 't9' })]);
  await assert.rejects(threads.publish(threadsPost(), blank.context), { unsure: true, retry: false });
  const working = network([json({ id: 't10' }), json({ status: 'FINISHED', id: 't10' }), gateway(), json({ status: 'IN_PROGRESS', id: 't10' })]);
  await assert.rejects(threads.publish(threadsPost(), working.context), { unsure: true, retry: false });
  // Plainly not posted (failed, expired, or still waiting to be published): a new try can't make a second post.
  for (const status of ['ERROR', 'EXPIRED', 'FINISHED']) {
    const plain = network([json({ id: 't11' }), json({ status: 'FINISHED', id: 't11' }), gateway(), json({ status, id: 't11' })]);
    await assert.rejects(threads.publish(threadsPost(), plain.context), { unsure: false, retry: true }, status);
  }
  const igBlank = network([json({ id: 'c9' }), json({ status_code: 'FINISHED' }), gateway(), json({ id: 'c9' })]);
  await assert.rejects(instagram.publish(igPost({ media: [jpeg()] }), igBlank.context), { unsure: true, retry: false });
});

test('Instagram: an error answer to the publish call checks whether the post went up anyway', async () => {
  const busy = () => graphError(2, 'Service temporarily unavailable', { is_transient: true }, 500);
  const up = network([json({ id: 'c6' }), json({ status_code: 'FINISHED' }), busy(), json({ status_code: 'PUBLISHED' })]);
  await assert.rejects(instagram.publish(igPost({ media: [jpeg()] }), up.context), { unsure: true, retry: false });
  assert.equal(address(up.calls[3]), 'https://graph.instagram.com/v27.0/c6');

  const down = network([json({ id: 'c7' }), json({ status_code: 'FINISHED' }), busy(), json({ status_code: 'FINISHED' })]);
  await assert.rejects(instagram.publish(igPost({ media: [jpeg()] }), down.context), { unsure: false, retry: true });

  // The publish call and the status check both fail: nobody can tell whether it's up, so it is never sent again on its own.
  const blind = network([json({ id: 'c8' }), json({ status_code: 'FINISHED' }), busy(), busy(), busy(), busy()]);
  await assert.rejects(instagram.publish(igPost({ media: [jpeg()] }), blind.context), { unsure: true, retry: false });
});
