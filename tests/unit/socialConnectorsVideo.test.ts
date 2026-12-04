// Social: the YouTube, TikTok and Pinterest connectors against a fake
// network. Each test queues the answers, runs one connector call and looks at
// every request it made: YouTube's resumable upload and its 308s, TikTok's
// init bodies, chunks and status, Pinterest's Pin bodies, video upload and
// boards, the one token refresh a send may make, and what a lost answer on
// the call that posts turns into.

import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { SocialSendError, answerWait, type ConnectorContext, type PublishRequest, type UploadFile } from '@/lib/social/connectors/types';
import { YOUTUBE_CHUNK_BYTES, youtube } from '@/lib/social/connectors/youtube';
import { tiktok } from '@/lib/social/connectors/tiktok';
import { pinterest } from '@/lib/social/connectors/pinterest';
import { defaultSettings } from '@/lib/social/networks';
import type { NetworkId, NetworkSettingsMap, PinterestSettings, SocialAccount, TikTokSettings, YouTubeSettings } from '@/lib/social/types';

const MiB = 1024 * 1024;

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
  const progress: number[] = [];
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
    progress(share) {
      progress.push(share);
    },
  };
  return { context, sent, saved, progress, unanswered: () => answers.length };
}

function json(status: number, body: unknown, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });
}

function empty(status: number, headers: Record<string, string> = {}): Response {
  return new Response(null, { status, headers });
}

function bodyOf(request: Sent): Record<string, unknown> {
  return JSON.parse(String(request.body)) as Record<string, unknown>;
}

function sizeOf(request: Sent): number {
  return (request.body as Blob).size;
}

const ZEROS = new Uint8Array(MiB);

/** A blob of `size` zero bytes, built from shared pieces so a big one costs its size once. */
function zeros(size: number, type: string): Blob {
  const parts: Uint8Array[] = [];
  for (let left = size; left > 0; left -= MiB) parts.push(left >= MiB ? ZEROS : ZEROS.subarray(0, left));
  return new Blob(parts, { type });
}

function video(size: number, shape: { width?: number; height?: number; duration?: number; coverAt?: number } = {}): UploadFile {
  return {
    blob: zeros(size, 'video/mp4'),
    type: 'video/mp4',
    name: 'clip.mp4',
    kind: 'video',
    width: shape.width ?? 1920,
    height: shape.height ?? 1080,
    duration: shape.duration ?? 600_000,
    coverAt: shape.coverAt,
  };
}

function picture(bytes: number[], type: string, extra: { alt?: string; url?: string } = {}): UploadFile {
  return { blob: new Blob([new Uint8Array(bytes)], { type }), type, name: 'shot.png', kind: 'image', width: 1290, height: 2796, ...extra };
}

/** The errors these tests cause on purpose are logged; keep them out of the output. */
function quiet(t: TestContext): void {
  t.mock.method(console, 'error', () => {});
}

/** Runs every pause at once, keeping how long each one asked for. */
function quickPauses(t: TestContext): number[] {
  const asked: number[] = [];
  const real = globalThis.setTimeout;
  globalThis.setTimeout = ((handler: () => void, ms?: number) => {
    // A call's wait for its answer (answerWait) keeps its length: sendRequest clears it when the answer comes.
    if ((ms ?? 0) >= answerWait({})) return real(handler, ms);
    asked.push(ms ?? 0);
    return real(handler, 0);
  }) as unknown as typeof setTimeout;
  t.after(() => {
    globalThis.setTimeout = real;
  });
  return asked;
}

function sendError(check: (error: SocialSendError) => void) {
  return (error: unknown) => {
    assert.ok(error instanceof SocialSendError, `a SocialSendError, not ${String(error)}`);
    check(error);
    return true;
  };
}

function account(network: NetworkId, details: Record<string, string> = {}): SocialAccount {
  return { id: `${network}-1`, workspaceId: 'w', network, remoteId: 'r-1', handle: 'maker', name: 'Maker', details, status: 'ok', connectedAt: 0 };
}

function freshToken(extra: Record<string, string> = {}): Record<string, string> {
  return { accessToken: 'token', expiresAt: String(Date.now() + 3_600_000), ...extra };
}

function post<N extends NetworkId>(network: N, settings: NetworkSettingsMap[N], media: UploadFile[], text = 'A caption', secrets = freshToken()): PublishRequest<N> {
  return { account: account(network, network === 'youtube' ? { channelId: 'UC1', uploads: 'UU1' } : {}), secrets, kind: 'post', text, media, settings };
}

// YouTube

const SESSION = 'https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&upload_id=session-1';
const LAUNCH: YouTubeSettings = { title: 'Launch day', privacy: 'public', madeForKids: false, tags: [] };

function uploaded(id: string, privacyStatus = 'public'): Response {
  return json(201, { id, snippet: { title: 'Launch day' }, status: { uploadStatus: 'uploaded', privacyStatus } });
}

test('YouTube opens a resumable upload with the size, type and details, then sends a small file in one PUT', async () => {
  const file = video(3 * MiB);
  const net = network(empty(200, { Location: SESSION }), uploaded('dQw4w9WgXcQ', 'unlisted'));
  const settings: YouTubeSettings = { title: '  Launch day ', privacy: 'unlisted', madeForKids: true, tags: ['app', ' launch ', ' '] };
  const published = await youtube.publish(post('youtube', settings, [file], 'What the app does'), net.context);
  assert.deepEqual(published, { remoteId: 'dQw4w9WgXcQ', url: 'https://youtu.be/dQw4w9WgXcQ' });
  assert.equal(net.sent.length, 2);
  const [start, put] = net.sent;
  const startUrl = new URL(start.url);
  assert.equal(start.method, 'POST');
  assert.equal(`${startUrl.origin}${startUrl.pathname}`, 'https://www.googleapis.com/upload/youtube/v3/videos');
  assert.equal(startUrl.searchParams.get('uploadType'), 'resumable');
  assert.equal(startUrl.searchParams.get('part'), 'snippet,status');
  assert.equal(start.headers.authorization, 'Bearer token');
  assert.equal(start.headers['x-upload-content-length'], String(3 * MiB));
  assert.equal(start.headers['x-upload-content-type'], 'video/mp4');
  assert.match(start.headers['content-type'], /^application\/json/);
  assert.deepEqual(bodyOf(start), {
    snippet: { title: 'Launch day', description: 'What the app does', tags: ['app', 'launch'], categoryId: '22' },
    status: { privacyStatus: 'unlisted', selfDeclaredMadeForKids: true },
  });
  assert.equal(put.method, 'PUT');
  assert.equal(put.url, SESSION);
  assert.equal(put.headers.authorization, 'Bearer token');
  assert.equal(put.headers['content-type'], 'video/mp4');
  assert.equal(put.headers['content-range'], undefined, 'a file that fits one PUT goes without a range');
  assert.equal(sizeOf(put), 3 * MiB);
});

test("a video YouTube keeps private when the post asked for more is unsure, with its id kept for Check again", async (t) => {
  quiet(t);
  const net = network(empty(200, { Location: SESSION }), uploaded('keptPrivate', 'private'));
  await assert.rejects(
    youtube.publish(post('youtube', LAUNCH, [video(MiB)]), net.context),
    sendError((error) => {
      assert.equal(error.unsure, true);
      assert.equal(error.ref, 'keptPrivate');
      assert.match(error.message, /kept the video private/);
    })
  );
});

test("a video YouTube shows to others than the post asked, or whose state YouTube doesn't say, is unsure with its id, never posted (round 8)", async (t) => {
  quiet(t);
  const publish = async (settings: YouTubeSettings, answer: Response) => {
    const net = network(empty(200, { Location: SESSION }), answer);
    return youtube.publish(post('youtube', settings, [video(MiB)]), net.context).catch((error: unknown) => error);
  };
  const unsure = (outcome: unknown, words: RegExp) => {
    assert.ok(outcome instanceof Error, 'never posted');
    const error = outcome as Error & { unsure?: boolean; ref?: string };
    assert.equal(error.unsure, true);
    assert.equal(error.ref, 'otherVideo1');
    assert.match(error.message, words);
  };
  // The audit's case: asked for private, YouTube made it public.
  unsure(await publish({ ...LAUNCH, privacy: 'private' }, uploaded('otherVideo1', 'public')), /shows the video as public, not private/);
  // Asked for unlisted, kept private: made unlisted by the person, not public.
  unsure(await publish({ ...LAUNCH, privacy: 'unlisted' }, uploaded('otherVideo1', 'private')), /kept the video private\. Make the video unlisted/);
  // An answer without the video's status, or with a privacy YouTube doesn't name.
  unsure(await publish(LAUNCH, json(201, { id: 'otherVideo1', snippet: { title: 'Launch day' } })), /didn't say who can see it/);
  unsure(await publish(LAUNCH, json(201, { id: 'otherVideo1', status: { uploadStatus: 'uploaded' } })), /didn't say who can see it/);
  // Exactly as asked: posted.
  assert.deepEqual(await publish({ ...LAUNCH, privacy: 'private' }, uploaded('otherVideo1', 'private')), { remoteId: 'otherVideo1', url: 'https://youtu.be/otherVideo1' });
});

test('YouTube sends a big file in chunks of 256 KiB multiples and carries on from the Range each 308 gives back', async () => {
  const chunk = YOUTUBE_CHUNK_BYTES;
  assert.equal(chunk % (256 * 1024), 0);
  const total = 2 * chunk + 1000;
  const net = network(
    empty(200, { Location: SESSION }),
    empty(308, { Range: `bytes=0-${chunk - 1}` }),
    // YouTube kept only the first 256 KiB of the second chunk.
    empty(308, { Range: `bytes=0-${chunk + 262_143}` }),
    uploaded('abcdefghijk')
  );
  const published = await youtube.publish(post('youtube', LAUNCH, [video(total)]), net.context);
  assert.equal(published.remoteId, 'abcdefghijk');
  const puts = net.sent.slice(1);
  assert.ok(puts.every((put) => put.method === 'PUT' && put.url === SESSION));
  assert.deepEqual(
    puts.map((put) => put.headers['content-range']),
    [`bytes 0-${chunk - 1}/${total}`, `bytes ${chunk}-${2 * chunk - 1}/${total}`, `bytes ${chunk + 262_144}-${total - 1}/${total}`]
  );
  assert.deepEqual(puts.map(sizeOf), [chunk, chunk, total - chunk - 262_144]);
  assert.deepEqual(net.progress, [chunk / total, (chunk + 262_144) / total, 1]);
  assert.equal(net.unanswered(), 0);
});

test('a lost answer on the last YouTube chunk asks how far the upload got, and is unsure when nobody can tell', async (t) => {
  quiet(t);
  quickPauses(t);
  const file = video(MiB);
  // The answer is lost; asking again shows the upload finished.
  const found = network(empty(200, { Location: SESSION }), new TypeError('network down'), uploaded('zyxwvutsrqp'));
  const published = await youtube.publish(post('youtube', LAUNCH, [file]), found.context);
  assert.equal(published.remoteId, 'zyxwvutsrqp');
  const check = found.sent[2];
  assert.equal(check.method, 'PUT');
  assert.equal(check.url, SESSION);
  assert.equal(check.headers['content-range'], `bytes */${MiB}`);
  assert.equal(check.body, undefined);

  // Neither the last chunk nor the question is answered.
  const lost = network(empty(200, { Location: SESSION }), new TypeError('network down'), new TypeError('still down'));
  await assert.rejects(
    youtube.publish(post('youtube', LAUNCH, [file]), lost.context),
    sendError((error) => {
      assert.equal(error.unsure, true);
      assert.equal(error.retry, false);
    })
  );
  assert.equal(lost.sent.length, 3, 'the video is not sent a second time');
});

test("YouTube: a failed last chunk, then a session YouTube no longer knows, is unsure and never a second upload", async (t) => {
  quiet(t);
  quickPauses(t);
  const unsure = sendError((error) => {
    assert.equal(error.unsure, true);
    assert.equal(error.retry, false);
  });
  // The outside audit's probe: a 502 to the last PUT, then a 404 when asked how far the upload got.
  // The session may be gone because the video was made.
  const gone = network(empty(200, { Location: SESSION }), empty(502), empty(404));
  await assert.rejects(youtube.publish(post('youtube', LAUNCH, [video(MiB)]), gone.context), unsure);
  assert.equal(gone.sent.length, 3, 'nothing is sent again');
  // A session lost on an earlier chunk can't have made a video: that is a plain try again.
  const early = network(empty(200, { Location: SESSION }), new TypeError('network down'), empty(404));
  await assert.rejects(
    youtube.publish(post('youtube', LAUNCH, [video(2 * YOUTUBE_CHUNK_BYTES)]), early.context),
    sendError((error) => {
      assert.equal(error.retry, true);
      assert.equal(error.unsure, false);
    })
  );
});

test('a square or vertical YouTube video up to 3 minutes links as a Short, anything else as a normal video', async () => {
  const shapes: Array<[{ width: number; height: number; duration: number }, string]> = [
    [{ width: 1080, height: 1920, duration: 59_000 }, 'https://www.youtube.com/shorts/shortshort1'],
    [{ width: 1080, height: 1080, duration: 180_000 }, 'https://www.youtube.com/shorts/shortshort1'],
    [{ width: 1080, height: 1920, duration: 181_000 }, 'https://youtu.be/shortshort1'],
    [{ width: 1920, height: 1080, duration: 30_000 }, 'https://youtu.be/shortshort1'],
  ];
  for (const [shape, url] of shapes) {
    const net = network(empty(200, { Location: SESSION }), uploaded('shortshort1'));
    const published = await youtube.publish(post('youtube', LAUNCH, [video(MiB, shape)]), net.context);
    assert.equal(published.url, url, `${shape.width}x${shape.height}, ${shape.duration} ms`);
  }
});

test('YouTube refreshes the token once after a 401, saves it and goes on with the new one', async (t) => {
  quiet(t);
  const refused = () => json(401, { error: { code: 401, message: 'Invalid Credentials', errors: [{ reason: 'authError', message: 'Invalid Credentials' }] } });
  const secrets = freshToken({ accessToken: 'stale', refreshToken: 'refresh-1', clientId: 'client-1', clientSecret: 'secret-1' });
  const net = network(refused(), json(200, { access_token: 'fresh', expires_in: 3599, token_type: 'Bearer' }), empty(200, { Location: SESSION }), uploaded('refreshedok'));
  const published = await youtube.publish(post('youtube', LAUNCH, [video(MiB)], 'Text', secrets), net.context);
  assert.equal(published.remoteId, 'refreshedok');
  const [first, refresh, again, put] = net.sent;
  assert.equal(first.headers.authorization, 'Bearer stale');
  assert.equal(refresh.method, 'POST');
  assert.equal(refresh.url, 'https://oauth2.googleapis.com/token');
  const form = new URLSearchParams(String(refresh.body));
  assert.deepEqual(Object.fromEntries(form), { client_id: 'client-1', client_secret: 'secret-1', grant_type: 'refresh_token', refresh_token: 'refresh-1' });
  assert.equal(again.headers.authorization, 'Bearer fresh');
  assert.equal(put.headers.authorization, 'Bearer fresh');
  assert.equal(net.saved.length, 1);
  assert.equal(net.saved[0].accessToken, 'fresh');
  assert.ok(Number(net.saved[0].expiresAt) > Date.now() + 3_500_000);

  // A second 401 after the refresh means signing in again: one refresh per send.
  const twice = network(refused(), json(200, { access_token: 'fresh-2', expires_in: 3599 }), refused());
  await assert.rejects(
    youtube.publish(post('youtube', LAUNCH, [video(MiB)], 'Text', secrets), twice.context),
    sendError((error) => assert.equal(error.signIn, true))
  );
  assert.equal(twice.sent.length, 3);

  // Without a refresh token there is nothing to try.
  const none = network(refused());
  await assert.rejects(
    youtube.publish(post('youtube', LAUNCH, [video(MiB)]), none.context),
    sendError((error) => assert.equal(error.signIn, true))
  );
  assert.equal(none.sent.length, 1);
});

// TikTok

const UPLOAD = 'https://open-upload.tiktokapis.com/video/?upload_id=7&upload_token=t';
const STATUS = 'https://open.tiktokapis.com/v2/post/publish/status/fetch/';
const SHARE: TikTokSettings = { ...defaultSettings('tiktok'), privacy: 'SELF_ONLY' };

function tiktokOk(data: unknown): Response {
  return json(200, { data, error: { code: 'ok', message: '', log_id: 'log' } });
}

function creator(options = ['PUBLIC_TO_EVERYONE', 'MUTUAL_FOLLOW_FRIENDS', 'SELF_ONLY']): Response {
  return tiktokOk({
    creator_nickname: 'Maker',
    creator_username: 'maker',
    privacy_level_options: options,
    comment_disabled: false,
    duet_disabled: false,
    stitch_disabled: false,
    max_video_post_duration_sec: 600,
  });
}

test('TikTok Direct Post: creator info, then init with the inverted toggles and the chunk maths for a 70 MB file, ranged PUTs, and the status until PUBLISH_COMPLETE', async (t) => {
  const pauses = quickPauses(t);
  const size = 70 * MiB;
  const net = network(
    creator(),
    tiktokOk({ publish_id: 'v_pub_file~v2.123', upload_url: UPLOAD }),
    ...Array.from({ length: 7 }, (_, index) => empty(index < 6 ? 206 : 201)),
    tiktokOk({ status: 'PROCESSING_UPLOAD', uploaded_bytes: size }),
    // The post id is bigger than a JavaScript number holds exactly.
    new Response('{"data":{"status":"PUBLISH_COMPLETE","publicaly_available_post_id":[7234567890123456789]},"error":{"code":"ok","message":"","log_id":"l"}}', { status: 200 })
  );
  const settings: TikTokSettings = { ...SHARE, privacy: 'PUBLIC_TO_EVERYONE', allowComments: false, allowDuet: true, allowStitch: false, yourBrand: true, brandedContent: false };
  const published = await tiktok.publish(post('tiktok', settings, [video(size, { width: 1080, height: 1920, duration: 30_000, coverAt: 2500 })], 'New screens #app'), net.context);
  assert.deepEqual(published, { remoteId: '7234567890123456789', remoteRef: 'v_pub_file~v2.123', url: 'https://www.tiktok.com/@maker/video/7234567890123456789' });

  const [info, init] = net.sent;
  assert.equal(info.method, 'POST');
  assert.equal(info.url, 'https://open.tiktokapis.com/v2/post/publish/creator_info/query/');
  assert.equal(info.headers.authorization, 'Bearer token');
  assert.equal(init.url, 'https://open.tiktokapis.com/v2/post/publish/video/init/');
  assert.deepEqual(bodyOf(init), {
    post_info: {
      title: 'New screens #app',
      privacy_level: 'PUBLIC_TO_EVERYONE',
      disable_comment: true,
      disable_duet: false,
      disable_stitch: true,
      brand_content_toggle: false,
      brand_organic_toggle: true,
      video_cover_timestamp_ms: 2500,
    },
    source_info: { source: 'FILE_UPLOAD', video_size: 73_400_320, chunk_size: 10_000_000, total_chunk_count: 7 },
  });

  const puts = net.sent.slice(2, 9);
  assert.ok(puts.every((put) => put.method === 'PUT' && put.url === UPLOAD && put.headers['content-type'] === 'video/mp4' && put.headers.authorization === undefined));
  assert.equal(puts[0].headers['content-range'], 'bytes 0-9999999/73400320');
  assert.equal(puts[5].headers['content-range'], 'bytes 50000000-59999999/73400320');
  // The last chunk carries the rest, as TikTok's chunk rules ask.
  assert.equal(puts[6].headers['content-range'], 'bytes 60000000-73400319/73400320');
  assert.deepEqual(puts.map(sizeOf), [10_000_000, 10_000_000, 10_000_000, 10_000_000, 10_000_000, 10_000_000, 13_400_320]);

  const polls = net.sent.slice(9);
  assert.equal(polls.length, 2);
  assert.ok(polls.every((poll) => poll.method === 'POST' && poll.url === STATUS && bodyOf(poll).publish_id === 'v_pub_file~v2.123'));
  assert.deepEqual(pauses, [2000, 5000]);
  assert.equal(net.unanswered(), 0);
});

test('TikTok inbox: init takes only the file, a small file goes whole, and SEND_TO_USER_INBOX ends the send', async (t) => {
  quickPauses(t);
  const size = 3 * MiB;
  const net = network(tiktokOk({ publish_id: 'v_inbox_file~v2.9', upload_url: UPLOAD }), empty(201), tiktokOk({ status: 'SEND_TO_USER_INBOX' }));
  const published = await tiktok.publish(post('tiktok', { ...defaultSettings('tiktok'), destination: 'inbox' }, [video(size)]), net.context);
  assert.deepEqual(published, { remoteId: 'v_inbox_file~v2.9', remoteRef: 'v_inbox_file~v2.9', url: 'https://www.tiktok.com/@maker' });
  assert.equal(net.sent.length, 3, 'no creator info for the inbox');
  const [init, put, poll] = net.sent;
  assert.equal(init.url, 'https://open.tiktokapis.com/v2/post/publish/inbox/video/init/');
  assert.deepEqual(bodyOf(init), { source_info: { source: 'FILE_UPLOAD', video_size: size, chunk_size: size, total_chunk_count: 1 } });
  assert.equal(put.headers['content-range'], `bytes 0-${size - 1}/${size}`);
  assert.equal(poll.url, STATUS);
});

test('a TikTok post that fails says why in plain words, and only a passing problem is tried again', async (t) => {
  quiet(t);
  quickPauses(t);
  const cases: Array<[string, string, boolean]> = [
    ['duration_check_failed', 'The video is too long or too short for TikTok', false],
    ['internal', 'TikTok had a problem on its side. The app tries again in a few minutes', true],
    ['spam_risk_too_many_posts', 'TikTok says the account has posted too often from apps today. Try again tomorrow', false],
  ];
  for (const [reason, words, retry] of cases) {
    const net = network(
      tiktokOk({ publish_id: 'p-1', upload_url: UPLOAD }),
      empty(201),
      tiktokOk({ status: 'PROCESSING_UPLOAD' }),
      tiktokOk({ status: 'FAILED', fail_reason: reason })
    );
    await assert.rejects(
      tiktok.publish(post('tiktok', { ...defaultSettings('tiktok'), destination: 'inbox' }, [video(MiB)]), net.context),
      sendError((error) => {
        assert.equal(error.message, words);
        assert.equal(error.retry, retry, reason);
        assert.equal(error.unsure, false);
      })
    );
    assert.equal(net.unanswered(), 0);
  }
});

test('TikTok photos need a web address for every photo, and go out pulled from those addresses with the photo title', async (t) => {
  quickPauses(t);
  const none = network();
  await assert.rejects(
    tiktok.publish(post('tiktok', SHARE, [picture([1], 'image/jpeg', { url: 'https://cdn.example.com/a.jpg' }), picture([2], 'image/jpeg')]), none.context),
    sendError((error) => assert.equal(error.message, 'TikTok only takes photos from a web address. Set that up in Settings under Picture links'))
  );
  assert.equal(none.sent.length, 0, 'nothing is sent');

  const net = network(creator(), tiktokOk({ publish_id: 'p_photo' }), tiktokOk({ status: 'PUBLISH_COMPLETE' }));
  const photos = [picture([1], 'image/jpeg', { url: 'https://cdn.example.com/a.jpg' }), picture([2], 'image/jpeg', { url: 'https://cdn.example.com/b.jpg' })];
  const published = await tiktok.publish(post('tiktok', { ...SHARE, title: 'Five screens', allowComments: true }, photos, 'Swipe through'), net.context);
  assert.equal(published.remoteRef, 'p_photo');
  const init = net.sent[1];
  assert.equal(init.url, 'https://open.tiktokapis.com/v2/post/publish/content/init/');
  assert.deepEqual(bodyOf(init), {
    media_type: 'PHOTO',
    post_mode: 'DIRECT_POST',
    post_info: { title: 'Five screens', description: 'Swipe through', privacy_level: 'SELF_ONLY', disable_comment: false, brand_content_toggle: false, brand_organic_toggle: false },
    source_info: { source: 'PULL_FROM_URL', photo_images: ['https://cdn.example.com/a.jpg', 'https://cdn.example.com/b.jpg'], photo_cover_index: 0 },
  });
});

test("TikTok's refusals come back in plain words: an unreviewed app posting publicly, and a posting cap sent with a 200", async (t) => {
  quiet(t);
  const settings: TikTokSettings = { ...SHARE, privacy: 'PUBLIC_TO_EVERYONE' };
  const unaudited = network(
    creator(),
    json(403, { error: { code: 'unaudited_client_can_only_post_to_private_accounts', message: 'Unaudited clients can only post to a private account', log_id: 'l' } })
  );
  await assert.rejects(
    tiktok.publish(post('tiktok', settings, [video(MiB)]), unaudited.context),
    sendError((error) => {
      assert.equal(error.message, "Your TikTok app needs TikTok's review to post publicly. Until then, TikTok only takes private posts on a private account");
      assert.equal(error.retry, false);
    })
  );
  assert.equal(unaudited.sent.length, 2, 'no upload after the refusal');

  const capped = network(json(200, { data: {}, error: { code: 'spam_risk_too_many_posts', message: 'too many posts', log_id: 'l' } }));
  await assert.rejects(
    tiktok.publish(post('tiktok', settings, [video(MiB)]), capped.context),
    sendError((error) => assert.equal(error.message, 'TikTok says the account has posted too often from apps today. Try again tomorrow'))
  );
  assert.equal(capped.sent.length, 1, 'stops at the creator info');
});

// Pinterest

const BOARD: PinterestSettings = { boardId: '549755885175', boardName: 'Apps', title: '', link: '' };

test('Pinterest sends one picture as image_base64 with the board, title, description, link and alt text', async () => {
  const bytes = [137, 80, 78, 71, 13, 10];
  const net = network(json(201, { id: '813744226420795884' }));
  const settings: PinterestSettings = { ...BOARD, title: ' New screens ', link: 'https://example.com/app' };
  const published = await pinterest.publish(post('pinterest', settings, [picture(bytes, 'image/png', { alt: 'The home screen' })], 'All the new screens'), net.context);
  assert.deepEqual(published, { remoteId: '813744226420795884', url: 'https://www.pinterest.com/pin/813744226420795884/' });
  assert.equal(net.sent.length, 1);
  const [create] = net.sent;
  assert.equal(create.method, 'POST');
  assert.equal(create.url, 'https://api.pinterest.com/v5/pins');
  assert.equal(create.headers.authorization, 'Bearer token');
  assert.deepEqual(bodyOf(create), {
    board_id: '549755885175',
    title: 'New screens',
    description: 'All the new screens',
    link: 'https://example.com/app',
    alt_text: 'The home screen',
    media_source: { source_type: 'image_base64', content_type: 'image/png', data: Buffer.from(bytes).toString('base64') },
  });
});

test('Pinterest sends 2 to 5 pictures as one multiple_image_base64 carousel', async () => {
  const files = [picture([1, 2, 3], 'image/jpeg', { alt: 'First screen' }), picture([4, 5], 'image/png'), picture([6], 'image/jpeg')];
  const net = network(json(201, { id: '77' }));
  await pinterest.publish(post('pinterest', BOARD, files, 'Three screens'), net.context);
  const body = bodyOf(net.sent[0]);
  assert.deepEqual(body.media_source, {
    source_type: 'multiple_image_base64',
    items: [
      { content_type: 'image/jpeg', data: 'AQID' },
      { content_type: 'image/png', data: 'BAU=' },
      { content_type: 'image/jpeg', data: 'Bg==' },
    ],
  });
  assert.equal(body.alt_text, 'First screen');
  assert.equal(body.board_id, '549755885175');
});

test('a Pinterest video is registered, uploaded with its form fields, polled until it succeeds, then pinned by media id with a cover frame', async (t) => {
  quickPauses(t);
  const address = 'https://pinterest-media-upload.s3-accelerate.amazonaws.com/';
  const fields = {
    'x-amz-date': '20261128T120000Z',
    'x-amz-signature': 'signature',
    'x-amz-security-token': 'security-token',
    'x-amz-algorithm': 'AWS4-HMAC-SHA256',
    key: 'uploads/11/aa/22/video',
    policy: 'policy',
    'x-amz-credential': 'credential',
    'Content-Type': 'multipart/form-data',
  };
  const media = (status: string) => json(200, { media_id: '5276484452847419312', media_type: 'video', status });
  const net = network(
    json(201, { media_id: '5276484452847419312', media_type: 'video', upload_url: address, upload_parameters: fields }),
    empty(204),
    media('registered'),
    media('processing'),
    media('succeeded'),
    json(201, { id: '99' })
  );
  const published = await pinterest.publish(post('pinterest', BOARD, [video(2 * MiB, { coverAt: 2400 })], 'A walk through the app'), net.context);
  assert.equal(published.remoteId, '99');
  assert.equal(net.sent.length, 6);
  const [register, upload, ...rest] = net.sent;
  assert.equal(register.method, 'POST');
  assert.equal(register.url, 'https://api.pinterest.com/v5/media');
  assert.deepEqual(bodyOf(register), { media_type: 'video' });
  assert.equal(upload.method, 'POST');
  assert.equal(upload.url, address);
  assert.equal(upload.headers.authorization, undefined, 'the upload address takes no Pinterest sign-in');
  const form = upload.body as FormData;
  assert.deepEqual(Array.from(form.keys()), [...Object.keys(fields), 'file'], 'the fields first, the file last');
  for (const [key, value] of Object.entries(fields)) assert.equal(form.get(key), value);
  assert.equal((form.get('file') as Blob).size, 2 * MiB);
  const polls = rest.slice(0, 3);
  assert.ok(polls.every((poll) => poll.method === 'GET' && poll.url === 'https://api.pinterest.com/v5/media/5276484452847419312'));
  const create = rest[3];
  assert.equal(create.url, 'https://api.pinterest.com/v5/pins');
  assert.deepEqual(bodyOf(create).media_source, { source_type: 'video_id', media_id: '5276484452847419312', cover_image_key_frame_time: 2 });
});

test('Pinterest boards come page by page, following the bookmark', async () => {
  const net = network(json(200, { items: [{ id: '1', name: 'Apps' }, { id: '2', name: 'Screens' }], bookmark: 'page-2' }), json(200, { items: [{ id: '3', name: 'Ideas' }], bookmark: null }));
  const boards = await pinterest.boards!({ account: account('pinterest'), secrets: freshToken() }, net.context);
  assert.deepEqual(boards, [
    { id: '1', name: 'Apps' },
    { id: '2', name: 'Screens' },
    { id: '3', name: 'Ideas' },
  ]);
  assert.equal(net.sent.length, 2);
  const [first, second] = net.sent.map((request) => new URL(request.url));
  assert.equal(first.pathname, '/v5/boards');
  assert.equal(first.searchParams.get('page_size'), '250');
  assert.equal(first.searchParams.get('bookmark'), null);
  assert.equal(second.searchParams.get('bookmark'), 'page-2');
});

// Every network

test('a lost answer on the call that makes the post is unsure and never sent again; one before it can be tried again', async (t) => {
  quiet(t);
  quickPauses(t);
  const unsure = sendError((error) => {
    assert.equal(error.unsure, true);
    assert.equal(error.retry, false);
  });

  const pin = network(new TypeError('network down'));
  await assert.rejects(pinterest.publish(post('pinterest', BOARD, [picture([1], 'image/png')]), pin.context), unsure);
  assert.equal(pin.sent.length, 1);

  const register = network(new TypeError('network down'));
  await assert.rejects(
    pinterest.publish(post('pinterest', BOARD, [video(MiB)]), register.context),
    sendError((error) => {
      assert.equal(error.retry, true);
      assert.equal(error.unsure, false);
    })
  );

  const photos = network(creator(), new TypeError('network down'));
  const pictures = [picture([1], 'image/jpeg', { url: 'https://cdn.example.com/a.jpg' })];
  await assert.rejects(tiktok.publish(post('tiktok', SHARE, pictures), photos.context), unsure);
  assert.equal(photos.sent.length, 2);

  // TikTok video: the last chunk's answer is lost and the status can't be read either.
  const chunk = network(tiktokOk({ publish_id: 'p-2', upload_url: UPLOAD }), new TypeError('network down'), ...Array.from({ length: 5 }, () => new TypeError('still down')));
  await assert.rejects(
    tiktok.publish(post('tiktok', { ...defaultSettings('tiktok'), destination: 'inbox' }, [video(MiB)]), chunk.context),
    sendError((error) => {
      assert.equal(error.unsure, true);
      // The publish id goes with it, so Check again can ask TikTok instead of searching.
      assert.equal(error.ref, 'p-2');
    })
  );
  assert.equal(chunk.sent.filter((request) => request.method === 'PUT').length, 1, 'the file is not sent a second time');
  assert.equal(chunk.unanswered(), 0);
});

test("TikTok's Check again asks the status by publish id: done is found, failed can go again, processing can't say yet", async () => {
  const ask = (answer: Response) => {
    const net = network(answer);
    return { net, found: tiktok.find!({ account: account('tiktok'), secrets: freshToken(), text: '', after: 0, ref: 'p-9' }, net.context) };
  };
  const done = ask(new Response('{"data":{"status":"PUBLISH_COMPLETE","publicaly_available_post_id":[7412345678901234567]},"error":{"code":"ok"}}', { status: 200 }));
  assert.deepEqual(await done.found, { remoteId: '7412345678901234567', remoteRef: 'p-9', url: 'https://www.tiktok.com/@maker/video/7412345678901234567' });
  assert.equal(done.net.sent[0].url, STATUS);
  assert.deepEqual(bodyOf(done.net.sent[0]), { publish_id: 'p-9' });
  // An inbox upload counts as found too: it is with the person in the TikTok app.
  assert.ok(await ask(tiktokOk({ status: 'SEND_TO_USER_INBOX' })).found);
  assert.equal(await ask(tiktokOk({ status: 'FAILED', fail_reason: 'file_format_check_failed' })).found, null);
  assert.equal(await ask(tiktokOk({ status: 'PROCESSING_UPLOAD' })).found, 'pending');
  // With no publish id and no words there is nothing to search for: only the person can say, never "not there".
  assert.equal(await tiktok.find!({ account: account('tiktok'), secrets: freshToken(), text: '  ', after: 0 }, network().context), 'unknown');
});

test("Pinterest's Check again through its API: the one Pin since with the words and the title the send gave it; anything less is \"can't tell\", never \"not there\"", async () => {
  const after = Date.now() - 3_600_000;
  const pin = (id: string, title: string, description: string, minutes: number) => ({ id, title, description, created_at: new Date(after + minutes * 60_000).toISOString() });
  const older = pin('100001', 'Coffee', 'Coffee is ready', -24 * 60);
  const ask = async (text: string, title: string | undefined, ...pages: unknown[]) => {
    const net = network(...pages.map((page) => json(200, page)));
    const found = await pinterest.find!({ account: account('pinterest'), secrets: freshToken(), text, after, ...(title !== undefined ? { title } : {}) }, net.context);
    return { found, asked: net.sent.length };
  };
  // The one with the words and the title: it.
  assert.deepEqual((await ask('Launch day is here', 'Launch', { items: [pin('200001', 'Launch', 'Launch day is here', 5), older], bookmark: null })).found, { remoteId: '200001', url: 'https://www.pinterest.com/pin/200001/' });
  // The words under another title: not that one, and not "not there" either.
  assert.equal((await ask('Launch day is here', 'Launch', { items: [pin('200001', 'Sunset', 'Launch day is here', 5), older], bookmark: null })).found, 'unknown');
  // Two with the words: which one the send made can't be told.
  assert.equal((await ask('Launch day is here', 'Launch', { items: [pin('200002', 'Launch', 'Launch day is here', 9), pin('200001', 'Launch', 'Launch day is here', 5), older], bookmark: null })).found, 'unknown');
  // None with the words, in a list that reaches back past the send: not there.
  assert.equal((await ask('Launch day is here', 'Launch', { items: [pin('200001', 'Sunset', 'Sunset walk', 5), older], bookmark: null })).found, null);
  // None in ten pages of Pins made since, with more to come: can't tell. Each page its own Pin and bookmark, as
  // Pinterest's are (round 11: a page given again is the same page, and says nothing of where the list ends).
  const full = (index: number) => ({ items: [pin(`20000${index}`, 'Sunset', 'Sunset walk', 30)], bookmark: `more-${index}` });
  assert.deepEqual(await ask('Launch day is here', 'Launch', ...Array.from({ length: 10 }, (_, index) => full(index))), { found: 'unknown', asked: 10 });
  // No words to look for: can't tell, and Pinterest isn't asked.
  assert.deepEqual(await ask('  ', 'Launch'), { found: 'unknown', asked: 0 });
});

test("refresh() asks only when the token is about to run out, with each network's own grant, and keeps the new tokens", async () => {
  const soon = String(Date.now() + 60_000);
  const later = network();
  assert.equal(await pinterest.refresh!({ account: account('pinterest'), secrets: freshToken({ refreshToken: 'pinr-1', clientId: 'app', clientSecret: 'key' }) }, later.context), null);
  assert.equal(later.sent.length, 0);

  const net = network(json(200, { access_token: 'pina-2', refresh_token: 'pinr-2', expires_in: 2_592_000, refresh_token_expires_in: 5_184_000, token_type: 'bearer' }));
  const secrets = { accessToken: 'pina-1', expiresAt: soon, refreshToken: 'pinr-1', clientId: 'app', clientSecret: 'key' };
  const fresh = await pinterest.refresh!({ account: account('pinterest'), secrets }, net.context);
  const [request] = net.sent;
  assert.equal(request.url, 'https://api.pinterest.com/v5/oauth/token');
  assert.equal(request.headers.authorization, `Basic ${Buffer.from('app:key').toString('base64')}`);
  assert.deepEqual(Object.fromEntries(new URLSearchParams(String(request.body))), { grant_type: 'refresh_token', refresh_token: 'pinr-1' });
  assert.equal(fresh?.secrets.accessToken, 'pina-2');
  assert.equal(fresh?.secrets.refreshToken, 'pinr-2');
  assert.equal(fresh?.secrets.clientId, 'app');
  assert.ok((fresh?.expiresAt ?? 0) > Date.now() + 5_000_000_000);
  assert.equal(net.saved[0].refreshToken, 'pinr-2', 'the new refresh token is kept straight away');

  const tt = network(json(200, { access_token: 'act.2', refresh_token: 'rft.2', expires_in: 86_400, refresh_expires_in: 31_536_000, open_id: 'o', scope: 'video.publish', token_type: 'Bearer' }));
  const tiktokFresh = await tiktok.refresh!({ account: account('tiktok'), secrets: { accessToken: 'act.1', expiresAt: soon, refreshToken: 'rft.1', clientKey: 'ck', clientSecret: 'cs' } }, tt.context);
  assert.equal(tt.sent[0].url, 'https://open.tiktokapis.com/v2/oauth/token/');
  assert.deepEqual(Object.fromEntries(new URLSearchParams(String(tt.sent[0].body))), { client_key: 'ck', client_secret: 'cs', grant_type: 'refresh_token', refresh_token: 'rft.1' });
  assert.equal(tiktokFresh?.secrets.refreshToken, 'rft.2');
});
