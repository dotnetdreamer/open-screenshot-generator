// Social: review findings that had no test (numbered as in .agents/social-progress.md).
// 2: a calendar drag never puts a scheduled post in the past, and never moves a series or a
//    post that went out (or tried to); a draft can go anywhere.
// 12: with Picture links turned off, Instagram and Threads pictures are stopped in the form
//    (canHostPictures) and at send time (sendBlocker keeps validatePost's public-media error),
//    while a time just past, a missing sign-in and the browser build are left to the send's own
//    messages.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MINUTE, moveRefusal } from '@/lib/social/schedule';
import { canHostPictures, type SocialState } from '@/lib/social/store';
import { sendBlocker, validatePost, type MediaInfo, type PostIssue } from '@/lib/social/validate';
import type { SocialAccount, SocialPost } from '@/lib/social/types';

const NOW = Date.UTC(2030, 2, 18, 12, 0);

function post(extra: Partial<SocialPost> = {}): SocialPost {
  return {
    id: 'p',
    workspaceId: 'w',
    state: 'scheduled',
    at: NOW + 60 * MINUTE,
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

function account(network: SocialAccount['network'], status: SocialAccount['status'] = 'ok'): SocialAccount {
  return { id: `${network}-1`, workspaceId: 'w', network, remoteId: '1', handle: 'me', name: 'Me', details: {}, status, connectedAt: 0 };
}

test('2: a drag never puts a scheduled post in the past, nor moves a series or a post that went out', () => {
  const daily = { every: 'day' as const, interval: 1, paused: false, skipped: [] };
  assert.equal(moveRefusal(post(), 0, NOW + 30_000, NOW), 'past');
  assert.equal(moveRefusal(post(), 0, NOW - 60 * MINUTE, NOW), 'past');
  assert.equal(moveRefusal(post(), 0, NOW + 2 * MINUTE, NOW), null);
  assert.equal(moveRefusal(post({ state: 'draft' }), 0, NOW - 60 * MINUTE, NOW), null);
  assert.equal(moveRefusal(post({ repeat: daily }), 0, NOW + 60 * MINUTE, NOW), 'locked');
  assert.equal(moveRefusal(post(), 1, NOW + 60 * MINUTE, NOW), 'locked');
  assert.equal(moveRefusal(undefined, 0, NOW + 60 * MINUTE, NOW), 'locked');
});

test('12: Picture links turned off, or no Page signed in, means no pictures for Instagram and Threads in the form', () => {
  const snapshot = (pictureHost: string | null | undefined, accounts: SocialAccount[]) => ({ pictureHost, accounts }) as unknown as SocialState;
  assert.equal(canHostPictures(snapshot(undefined, [account('facebook')])), true);
  assert.equal(canHostPictures(snapshot('facebook-1', [account('facebook')])), true);
  assert.equal(canHostPictures(snapshot(null, [account('facebook')])), false);
  assert.equal(canHostPictures(snapshot(undefined, [account('facebook', 'needs-sign-in')])), false);
  assert.equal(canHostPictures(snapshot(undefined, [account('instagram')])), false);
});

test("12: at send time Picture links off stops an Instagram picture, and the send's own messages are left alone", () => {
  const media = new Map<string, MediaInfo>([['square', { id: 'square', name: 'square.jpg', kind: 'image', type: 'image/jpeg', size: 100_000, width: 1000, height: 1000 }]]);
  const instagram = account('instagram');
  const picture = post({ accountIds: [instagram.id], media: [{ mediaId: 'square' }] });
  const check = (publicMedia: boolean) => validatePost(picture, { accounts: [instagram], media, now: NOW, desktop: true, publicMedia, scheduling: true });
  assert.equal(sendBlocker(check(false), 'instagram')?.code, 'public-media');
  assert.equal(sendBlocker(check(true), 'instagram'), undefined);

  const issue = (code: string, extra: Partial<PostIssue> = {}): PostIssue => ({ level: 'error', field: 'time', code, message: code, ...extra });
  assert.equal(sendBlocker([issue('past'), issue('sign-in', { network: 'instagram' }), issue('desktop-only')], 'instagram'), undefined);
  assert.equal(sendBlocker([issue('too-long', { network: 'x' })], 'instagram'), undefined);
  assert.equal(sendBlocker([issue('too-long', { network: 'x' })], 'x')?.code, 'too-long');
  assert.equal(sendBlocker([issue('empty', { level: 'warning' })], 'x'), undefined);
  assert.equal(sendBlocker([issue('no-accounts', { network: undefined })], 'x')?.code, 'no-accounts');
});
