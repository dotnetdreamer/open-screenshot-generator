// When a network's website said no to a post (src/lib/social/web/site.ts
// refusalIn): only words the site says after the click, in an alert or a
// toast that links to no post. A post box that just stays as it was says
// nothing either way (round 8): the post may still be on its way.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { messagesIn, refusalIn } from '@/lib/social/web/site';
import type { PageState } from '@/lib/social/web/protocol';

const page = (extra: Partial<PageState>) =>
  ({ url: 'https://www.threads.com/@pine', ready: 'complete', visibility: 'visible', automated: false, signedIn: true, handle: 'pine', locked: false, composer: true, inDialog: true, text: 'Launch day', postButton: 'enabled', attached: 0, uploading: false, alerts: [], toast: null, width: 1000, height: 760, ...extra }) as PageState;

test("words of refusal are the site's only when no look before the click showed them: an alert, or a toast without a link to a post (round 8)", () => {
  const before = new Set(messagesIn(page({ alerts: ['Your draft was saved'], toast: { text: 'Posted. View', status: '123', href: '/@pine/post/123' } })));
  // The toast linking to a post is no refusal, and was never set aside as one.
  assert.deepEqual([...before], ['Your draft was saved']);
  // An alert already up before the click: nothing new said.
  assert.equal(refusalIn(page({ alerts: ['Your draft was saved'] }), before), '');
  // Nothing said at all: nothing.
  assert.equal(refusalIn(page({}), before), '');
  // Words said after the click: X's, Threads', LinkedIn's or Facebook's answer to this post.
  assert.equal(refusalIn(page({ alerts: ['Your draft was saved', 'Something went wrong'] }), before), 'Something went wrong');
  assert.equal(refusalIn(page({ toast: { text: 'Whoops! You already said that.', status: '', href: '' } }), before), 'Whoops! You already said that.');
  // A toast for a post, or blank words: never a refusal.
  assert.equal(refusalIn(page({ toast: { text: 'Posted. View', status: '456', href: '/@pine/post/456' } }), before), '');
  assert.equal(refusalIn(page({ alerts: ['   '] }), before), '');
  assert.deepEqual(messagesIn(null), []);
});
