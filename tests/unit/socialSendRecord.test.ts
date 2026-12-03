// What a send keeps with its record from the moment it starts (Delivery.sent)
// and what Check again asks a network about from it (src/lib/social/sender.ts):
// the words, a Pin's title and a YouTube video's visibility as they went out,
// never the post as it was edited since.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { searchFor, sentOf } from '@/lib/social/sender';
import type { SocialPost } from '@/lib/social/types';

test("what a send carries is kept with it, a YouTube video's visibility too, and Check again looks for that, not the post as it is now", () => {
  const post = {
    kind: 'post',
    caption: 'Launch day',
    followUps: [],
    networks: { youtube: { settings: { title: 'Launch', privacy: 'unlisted', madeForKids: false, tags: [] } }, pinterest: { settings: { boardId: 'Ideas', boardName: 'Ideas', title: 'A Pin', link: '' } } },
  } as unknown as SocialPost;
  assert.deepEqual(sentOf(post, 'youtube'), { text: 'Launch day', title: undefined, privacy: 'unlisted', followUps: [] });
  assert.equal(sentOf(post, 'pinterest').title, 'A Pin');
  assert.equal(sentOf(post, 'pinterest').privacy, undefined);
  // A YouTube post that never picked one goes public, and is looked for as one.
  assert.equal(sentOf({ ...post, networks: { youtube: { settings: { title: 'Launch' } } } } as unknown as SocialPost, 'youtube').privacy, 'public');
  // The post edited since to private: Check again still asks about the visibility the send carried.
  const edited = { ...post, updatedAt: 5000, networks: { youtube: { settings: { title: 'Launch', privacy: 'private' } } } } as unknown as SocialPost;
  assert.deepEqual(searchFor({ sent: sentOf(post, 'youtube'), pressedAt: 1000, updatedAt: 9000, runAt: 500 }, edited, 'youtube'), { text: 'Launch day', after: 1000, privacy: 'unlisted' });
  // A record from before sends kept what they carried, the post unsaved since the run: the post as it is, from an
  // hour before the record ended.
  assert.deepEqual(searchFor({ updatedAt: 9_000_000, runAt: 6000 }, edited, 'youtube'), { text: 'Launch day', after: 9_000_000 - 3_600_000, privacy: 'private' });
});

test("a record that didn't keep what its send carried is never asked with a post saved since: Check again can't tell (round 8)", () => {
  const post = (updatedAt: number, privacy: string) =>
    ({ kind: 'post', caption: 'Launch day', followUps: [], updatedAt, networks: { youtube: { settings: { title: 'Launch', privacy } }, pinterest: { settings: { boardId: 'Ideas', boardName: 'Ideas', title: 'A Pin', link: '' } } } }) as unknown as SocialPost;
  // The audit's case: an older record without the visibility, the post since changed to private.
  assert.equal(searchFor({ updatedAt: 9_000_000, runAt: 6000 }, post(7000, 'private'), 'youtube'), null);
  // The same with the press noted: from the press on.
  assert.equal(searchFor({ updatedAt: 9_000_000, runAt: 6000, pressedAt: 8000 }, post(8500, 'private'), 'youtube'), null);
  assert.deepEqual(searchFor({ updatedAt: 9_000_000, runAt: 6000, pressedAt: 8000 }, post(7500, 'private'), 'youtube'), { text: 'Launch day', after: 8000, privacy: 'private' });
  // A record that kept the words but not the visibility (made before it kept that), the post since saved: can't tell.
  assert.equal(searchFor({ sent: { text: 'Launch day', followUps: [] }, updatedAt: 9_000_000, runAt: 6000 }, post(7000, 'private'), 'youtube'), null);
  // Nor a Pin's title.
  assert.equal(searchFor({ sent: { text: 'Launch day', followUps: [] }, updatedAt: 9_000_000, runAt: 6000 }, post(7000, 'public'), 'pinterest'), null);
  // A network that keeps neither: the words alone, kept, whatever was saved since.
  assert.deepEqual(searchFor({ sent: { text: 'Launch day', followUps: [] }, updatedAt: 9_000_000, runAt: 6000 }, post(7000, 'public'), 'x'), { text: 'Launch day', after: 9_000_000 - 3_600_000 });
});
