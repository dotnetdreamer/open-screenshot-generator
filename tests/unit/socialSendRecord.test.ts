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
  const edited = { ...post, networks: { youtube: { settings: { title: 'Launch', privacy: 'private' } } } } as unknown as SocialPost;
  assert.deepEqual(searchFor({ sent: sentOf(post, 'youtube'), pressedAt: 1000, updatedAt: 9000 }, edited, 'youtube'), { text: 'Launch day', after: 1000, privacy: 'unlisted' });
  // A record from before the send kept it: the post as it is, from an hour before the record ended.
  assert.deepEqual(searchFor({ updatedAt: 9_000_000 }, edited, 'youtube'), { text: 'Launch day', after: 9_000_000 - 3_600_000, privacy: 'private' });
});
