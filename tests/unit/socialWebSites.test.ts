// Posting through the networks' own websites (src/lib/social/web), past X:
// how each site's reader knows a post by its address and tells its time from
// its id, how the connectors hand an account signed in on a site to its window
// code, and what New post says about the settings a website can't apply.
// The windows themselves are checked live (Facebook) and the rest by hand.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isPageAccount, signedInOnSite, withSite } from '@/lib/social/connectors/site';
import type { Connector, ConnectorContext, UploadFile } from '@/lib/social/connectors/types';
import { siteOf } from '@/lib/social/web/reader';
import { postOf } from '@/lib/social/web/reader/facebook';
import { activityOf, timeOfActivity, vanityIn } from '@/lib/social/web/reader/linkedin';
import { codeOf, timeOfCode } from '@/lib/social/web/reader/meta';
import { pinOf } from '@/lib/social/web/reader/pinterest';
import { timeOfVideo, videoOf } from '@/lib/social/web/reader/tiktok';
import { channelOf, videoIdOf } from '@/lib/social/web/reader/youtube';
import { handleOf, profileAddress, samePage } from '@/lib/social/web/facebook';
import { notOnTheUploadPage } from '@/lib/social/web/tiktok';
import { titleFor } from '@/lib/social/web/youtube';
import { sameWords } from '@/lib/social/web/site';
import { validatePost, type MediaInfo } from '@/lib/social/validate';
import type { SocialAccount, SocialPost } from '@/lib/social/types';

const MADE = Date.UTC(2026, 11, 2, 15, 30, 0);

test('each site is known from its page address, country sites and sign-in pages included', () => {
  assert.equal(siteOf('x.com'), 'x');
  assert.equal(siteOf('www.linkedin.com'), 'linkedin');
  assert.equal(siteOf('www.facebook.com'), 'facebook');
  assert.equal(siteOf('www.instagram.com'), 'instagram');
  assert.equal(siteOf('www.threads.com'), 'threads');
  assert.equal(siteOf('www.threads.net'), 'threads');
  assert.equal(siteOf('www.tiktok.com'), 'tiktok');
  assert.equal(siteOf('studio.youtube.com'), 'youtube');
  assert.equal(siteOf('nl.pinterest.com'), 'pinterest');
  assert.equal(siteOf('www.pinterest.co.uk'), 'pinterest');
  assert.equal(siteOf('accounts.google.com'), null);
  assert.equal(siteOf('evil-x.com'), null);
  assert.equal(siteOf('facebook.com.evil.example'), null);
});

test('Facebook: a post is known by its own link, which is empty until the pointer passes over its date', () => {
  const post = postOf('https://www.facebook.com/dev.kiik/posts/pfbid02wwsDH9VaYTutYgpBSu?__cft__[0]=AZj&__tn__=%2CO%2CP-R');
  assert.deepEqual(post, { id: 'pfbid02wwsDH9VaYTutYgpBSu', url: 'https://www.facebook.com/dev.kiik/posts/pfbid02wwsDH9VaYTutYgpBSu' });
  // Facebook's date link before the pointer passes over it.
  assert.equal(postOf('?__cft__[0]=AZjNLrHMO-2Z0p3k&__tn__=%2CO%2CP-R#?cff'), null);
  assert.equal(postOf('https://www.facebook.com/photo/?fbid=6132168820161461&set=a.470206026357797')?.id, '6132168820161461');
  assert.equal(postOf('https://www.facebook.com/permalink.php?story_fbid=123456789&id=42')?.id, '123456789');
  assert.equal(postOf('https://evil.example/posts/pfbid0123456'), null);
  // facebook.com/me goes on to the profile's own address, which names the account.
  assert.equal(profileAddress('https://www.facebook.com/dev.kiik/'), 'https://www.facebook.com/dev.kiik');
  assert.equal(profileAddress('https://www.facebook.com/profile.php?id=100001052125501'), 'https://www.facebook.com/profile.php?id=100001052125501');
  assert.equal(profileAddress('https://www.facebook.com/me'), '');
  assert.equal(profileAddress('https://www.facebook.com/marketplace/'), '');
  assert.equal(handleOf('https://www.facebook.com/dev.kiik', '1'), 'dev.kiik');
  assert.equal(handleOf('https://www.facebook.com/profile.php?id=100001052125501', '1'), '100001052125501');
  assert.equal(samePage('https://www.facebook.com/dev.kiik/', 'https://www.facebook.com/me'), true);
  assert.equal(samePage('https://www.facebook.com/', 'https://www.facebook.com/me'), false);
  assert.equal(samePage('https://www.facebook.com/dev.kiik/', 'https://www.facebook.com/dev.kiik'), true);
});

test('LinkedIn: a post is its activity URN, whose top bits are the time it was made', () => {
  const id = (BigInt(MADE) << BigInt(22)).toString();
  assert.equal(timeOfActivity(id), MADE);
  assert.equal(timeOfActivity('12'), 0);
  assert.equal(activityOf(`https://www.linkedin.com/feed/update/urn:li:activity:${id}/`), id);
  assert.equal(activityOf(`urn%3Ali%3Aactivity%3A${id}`), id);
  assert.equal(activityOf('urn:li:share:123'), '');
  assert.equal(vanityIn('https://www.linkedin.com/in/jane-doe-123/'), 'jane-doe-123');
  assert.equal(vanityIn('https://www.linkedin.com/in/me/'), '');
  assert.equal(vanityIn('https://www.linkedin.com/feed/'), '');
});

test("Instagram and Threads: a post's shortcode is its id, which carries the time it was made", () => {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
  let id = (BigInt(MADE - 1314220021721) << BigInt(23)) + BigInt(1234);
  let code = '';
  while (id > BigInt(0)) {
    code = alphabet[Number(id % BigInt(64))] + code;
    id /= BigInt(64);
  }
  assert.equal(code.length, 11);
  assert.equal(timeOfCode(code), MADE);
  assert.equal(codeOf(`/p/${code}/`), code);
  assert.equal(codeOf(`https://www.instagram.com/reel/${code}/?igsh=abc`), code);
  assert.equal(codeOf(`/@pine.studio/post/${code}`), code);
  assert.equal(codeOf('/pine.studio/'), '');
});

test('TikTok, YouTube and Pinterest: ids from their own addresses, and a TikTok id carries its time', () => {
  const tiktok = (BigInt(Math.floor(MADE / 1000)) << BigInt(32)).toString();
  assert.equal(timeOfVideo(tiktok), Math.floor(MADE / 1000) * 1000);
  assert.equal(videoOf(`https://www.tiktok.com/@pine/video/${tiktok}?lang=en`), tiktok);
  assert.equal(videoOf('https://www.tiktok.com/@pine'), '');
  assert.equal(videoIdOf('https://youtu.be/dQw4w9WgXcQ'), 'dQw4w9WgXcQ');
  assert.equal(videoIdOf('https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=4'), 'dQw4w9WgXcQ');
  assert.equal(videoIdOf('https://studio.youtube.com/video/dQw4w9WgXcQ/edit'), 'dQw4w9WgXcQ');
  assert.equal(videoIdOf('https://youtu.be/short'), '');
  assert.equal(channelOf('https://studio.youtube.com/channel/UC1234567890123456789012/videos/upload'), 'UC1234567890123456789012');
  assert.equal(pinOf('/pin/1020698809043261321/'), '1020698809043261321');
  assert.equal(pinOf('/pine/boards/'), '');
});

test("a page that folds a long post behind 'more' still shows the post's words", () => {
  const words = 'Our new release brings dark mode, faster exports and a calendar you can share with your whole team.';
  assert.equal(sameWords('Our new release  brings dark mode, faster exports', 'our new release brings dark mode, faster exports'), true);
  assert.equal(sameWords(`${words.slice(0, 60)}… See more`, words), true);
  assert.equal(sameWords('Our new… more', words), false, 'too short to tell one post from another');
  assert.equal(sameWords('', words), false);
});

test("YouTube's title is the post's own, else its first line, cut to 100 characters; TikTok's website keeps its own settings", () => {
  assert.equal(titleFor({ title: '  Launch day ' }, 'Words'), 'Launch day');
  assert.equal(titleFor({ title: '' }, '\nFirst line\nSecond'), 'First line');
  assert.equal(titleFor(undefined, 'a'.repeat(140)).length, 100);
  assert.equal(titleFor({ title: 'Less <than> more' }, ''), 'Less than more');
  assert.deepEqual(notOnTheUploadPage({ privacy: 'PUBLIC_TO_EVERYONE', allowComments: true, allowDuet: true, allowStitch: true }), []);
  assert.deepEqual(notOnTheUploadPage({ privacy: '' }), []);
  assert.deepEqual(notOnTheUploadPage({ privacy: 'SELF_ONLY', allowDuet: false, brandedContent: true, destination: 'inbox' }), [
    'who can watch other than Everyone',
    'turning off comments, Duet or Stitch',
    'saying the video promotes a brand',
    "sending it to TikTok's inbox",
  ]);
});

function account(network: SocialAccount['network'], extra: Partial<SocialAccount> = {}): SocialAccount {
  return { id: `${network}-1`, workspaceId: 'w', network, remoteId: '1', handle: 'pine', name: 'Pine', details: {}, status: 'ok', connectedAt: 0, ...extra };
}

const onSite = (network: SocialAccount['network']) => account(network, { id: `${network}-site`, details: { auth: 'browser' } });

function post(extra: Partial<SocialPost> = {}): SocialPost {
  return { id: 'p', workspaceId: 'w', state: 'scheduled', at: 2_000_000_000_000, timeZone: 'Europe/Amsterdam', timing: 'set', kind: 'post', accountIds: [], caption: 'Hello', media: [], networks: {}, followUps: [], repeat: null, createdAt: 0, updatedAt: 0, ...extra };
}

const media = new Map<string, MediaInfo>([
  ['square', { id: 'square', name: 'square.jpg', kind: 'image', type: 'image/jpeg', size: 100_000, width: 1000, height: 1000 }],
  ['second', { id: 'second', name: 'second.jpg', kind: 'image', type: 'image/jpeg', size: 100_000, width: 1000, height: 1000 }],
  ['clip', { id: 'clip', name: 'clip.mp4', kind: 'video', type: 'video/mp4', size: 5_000_000, width: 1080, height: 1920, duration: 20_000 }],
]);

const context = (accounts: SocialAccount[], extra: Partial<Parameters<typeof validatePost>[1]> = {}) => ({ accounts, media, now: 1_900_000_000_000, desktop: true, publicMedia: true, scheduling: true, ...extra });

test('New post: a website account needs no picture links and no TikTok pick, and says what its website leaves out', () => {
  // Instagram and Threads fetch pictures from a web address only through their API.
  const picture = post({ media: [{ mediaId: 'square' }] });
  assert.ok(validatePost(picture, context([account('instagram')], { publicMedia: false })).some((issue) => issue.code === 'public-media'));
  assert.ok(!validatePost(picture, context([onSite('instagram')], { publicMedia: false })).some((issue) => issue.code === 'public-media'));
  assert.ok(!validatePost(post({ media: [{ mediaId: 'clip' }] }), context([onSite('threads')])).some((issue) => issue.code === 'video-url'), 'Threads takes a video through its website');
  // TikTok asks apps to make people pick who can watch; its website has Everyone picked already.
  const video = post({ media: [{ mediaId: 'clip' }] });
  assert.ok(validatePost(video, context([account('tiktok')])).some((issue) => issue.code === 'tt-privacy'));
  assert.ok(!validatePost(video, context([onSite('tiktok')])).some((issue) => issue.code === 'tt-privacy'));
  const privateVideo = post({ media: [{ mediaId: 'clip' }], networks: { tiktok: { settings: { privacy: 'SELF_ONLY' } } } });
  const refused = validatePost(privateVideo, context([onSite('tiktok')])).find((issue) => issue.code === 'site-refuses');
  assert.equal(refused?.level, 'error');
  assert.equal(refused?.message, "@pine posts through TikTok's website, which can't do who can watch other than Everyone. Change it here, or connect TikTok's API");
  // A Facebook story needs the Graph API; a Threads topic goes out without it, with a warning.
  assert.ok(validatePost(post({ kind: 'story', media: [{ mediaId: 'square' }] }), context([onSite('facebook')])).some((issue) => issue.code === 'site-refuses' && issue.level === 'error'));
  const topic = validatePost(post({ networks: { threads: { settings: { topic: 'launch' } } } }), context([onSite('threads')])).find((issue) => issue.code === 'site-leaves-out');
  assert.equal(topic?.level, 'warning');
  assert.equal(topic?.message, "@pine posts through Threads' website, which leaves out the topic. Those need the Threads API");
  assert.ok(validatePost(post({ media: [{ mediaId: 'square' }, { mediaId: 'second' }], networks: { pinterest: { settings: { boardId: 'Ideas', boardName: 'Ideas' } } } }), context([onSite('pinterest')])).some((issue) => issue.code === 'site-leaves-out'));
  // An API account is told none of this.
  assert.ok(!validatePost(post({ networks: { threads: { settings: { topic: 'launch' } } } }), context([account('threads')])).some((issue) => issue.code.startsWith('site-')));
});

test("only a Page through the Graph API holds pictures for Instagram and Threads, never a profile signed in on facebook.com", () => {
  assert.equal(isPageAccount(account('facebook')), true);
  assert.equal(isPageAccount(onSite('facebook')), false);
  assert.equal(isPageAccount(account('instagram')), false);
  assert.equal(signedInOnSite(onSite('tiktok')), true);
  assert.equal(signedInOnSite(account('tiktok')), false);
});

test('a connector hands an account signed in on the site to its window code, and what the site can\'t do answers "nothing there"', async () => {
  const calls: string[] = [];
  const api: Connector = {
    network: 'tiktok',
    publish: async () => {
      calls.push('api publish');
      return { remoteId: 'api' };
    },
    find: async () => {
      calls.push('api find');
      return null;
    },
    stats: async () => {
      calls.push('api stats');
      return [];
    },
    refresh: async () => {
      calls.push('api refresh');
      return null;
    },
  };
  let loads = 0;
  const wrapped = withSite(api, async () => {
    loads += 1;
    return {
      publish: async () => {
        calls.push('site publish');
        return { remoteId: 'site' };
      },
    };
  });
  const context: ConnectorContext = { fetch, saveSecrets: async () => {} };
  const request = (who: SocialAccount) => ({ account: who, secrets: {}, kind: 'post' as const, text: 'Hi', media: [] as UploadFile[], settings: {} as never });
  assert.equal((await wrapped.publish(request(onSite('tiktok')), context)).remoteId, 'site');
  assert.equal((await wrapped.publish(request(account('tiktok')), context)).remoteId, 'api');
  assert.equal(await wrapped.find!({ account: onSite('tiktok'), secrets: {}, text: 'Hi', after: 0 }, context), 'unknown');
  assert.deepEqual(await wrapped.stats!({ account: onSite('tiktok'), secrets: {}, posts: [] }, context), []);
  assert.equal(await wrapped.refresh!({ account: onSite('tiktok'), secrets: {} }, context), null);
  // The API's own methods only, and the window code loads only for an account that posts through the site.
  assert.equal(wrapped.reply, undefined);
  assert.deepEqual(calls, ['site publish', 'api publish']);
  assert.equal(loads, 3);
});
