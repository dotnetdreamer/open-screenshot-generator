// The rules round 9 added to Social's posting through a network's website
// and its API (src/lib/social/web/site.ts, connectors/types.ts), on their
// own: a list read keeps what it showed and drops what it took away, a site's
// words after the click count only once its list says the post isn't there,
// a toast that links anywhere is never a refusal, and a network's list counts
// only when every entry in it is a post with its id. The flows that use them
// are tested in socialWebChecks, socialWebX and socialApiFind.

import { after, before, mock, test } from 'node:test';
import assert from 'node:assert/strict';
import { afterRefusal, CLOCK_ALLOWANCE, ListSeen, messagesIn, takenCouldBe, type ListedPost, type SiteFlow } from '@/lib/social/web/site';
import { allRows, idIn, SocialSendError, type Published } from '@/lib/social/connectors/types';
import type { PageState } from '@/lib/social/web/protocol';

const post = (id: string, extra: Partial<ListedPost> = {}): ListedPost => ({ id, postedAt: 1000, pinned: false, text: id, ...extra });

before(() => mock.timers.enable({ apis: ['setTimeout'] }));
after(() => mock.timers.reset());

test('a list read keeps a post it showed while it stays, or once it was scrolled out of sight from the top; one it took away is no longer listed', () => {
  const seen = new ListSeen<ListedPost>();
  assert.equal(seen.take([post('a'), post('b'), post('c')]), 3);
  // Read again as it was: nothing new.
  assert.equal(seen.take([post('a'), post('b'), post('c')]), 0);
  // Before any scroll, a post that leaves the list was taken away: a change, and no longer listed.
  assert.equal(seen.take([post('a'), post('c')]), 1);
  assert.deepEqual(seen.posts().map((entry) => entry.id), ['a', 'c']);
  assert.deepEqual(seen.taken().map((entry) => entry.id), ['b']);
  // It comes back: listed again, and that is a change too.
  assert.equal(seen.take([post('a'), post('b'), post('c')]), 1);
  assert.deepEqual(seen.taken(), []);
  // Scrolled: the posts above the first one still listed went out of sight, and stay listed.
  seen.scroll();
  assert.equal(seen.take([post('c'), post('d')]), 1);
  assert.deepEqual(seen.posts().map((entry) => entry.id), ['a', 'b', 'c', 'd']);
  // Scrolled or not, one that leaves from below a post still listed was taken away.
  assert.equal(seen.take([post('c'), post('e')]), 2);
  assert.deepEqual(seen.taken().map((entry) => entry.id), ['d']);
  // A post whose words changed is a change; a read that couldn't be made says nothing.
  assert.equal(seen.take([post('c', { text: 'changed' }), post('e')]), 1);
  assert.equal(seen.take(null), null);
  assert.equal(seen.size, 5);
});

test('a post a list took away could be the one a send made when it is the account\'s own, made since the press or with no time', () => {
  const after = Date.UTC(2026, 11, 4, 12);
  const own = (entry: ListedPost) => entry.handle === 'pine';
  assert.equal(takenCouldBe([post('a', { handle: 'pine', postedAt: after + 5000 })], after, own), true);
  assert.equal(takenCouldBe([post('a', { handle: 'pine', postedAt: after - CLOCK_ALLOWANCE + 1 })], after, own), true);
  assert.equal(takenCouldBe([post('a', { handle: 'pine', postedAt: 0 })], after, own), true);
  // Older, or someone else's: it says nothing about the post.
  assert.equal(takenCouldBe([post('a', { handle: 'pine', postedAt: after - 86_400_000 })], after, own), false);
  assert.equal(takenCouldBe([post('a', { handle: 'other', postedAt: after + 5000 })], after, own), false);
  assert.equal(takenCouldBe([], after, own), false);
});

const page = (toast: PageState['toast'], alerts: string[] = []) =>
  ({ url: 'https://x.com/compose/post', ready: 'complete', visibility: 'visible', automated: false, signedIn: true, handle: 'pine', locked: false, composer: true, inDialog: true, text: 'Launch day', postButton: 'enabled', attached: 0, uploading: false, alerts, toast, width: 1000, height: 760 }) as PageState;

test('a toast that links anywhere, even with no address the reader can follow, is never words of refusal', () => {
  // The audit's case: X's "Your post was sent. View", its link's address not filled in.
  assert.deepEqual(messagesIn(page({ text: 'Your post was sent. View', status: '', href: '', linked: true })), []);
  // A toast with no link at all, and alerts: words the site may have said no with.
  assert.deepEqual(messagesIn(page({ text: 'Whoops! You already said that.', status: '', href: '' }, ['Something went wrong'])), ['Something went wrong', 'Whoops! You already said that.']);
});

test("a site's words after the click are \"didn't post it\" only once its list reads the post as not there; found there, it is the post; anything less, it may be there", async () => {
  const site = { network: 'x', name: 'X', home: 'https://x.com/home', signIn: 'https://x.com/i/flow/login' } as SiteFlow;
  const found: Published = { remoteId: '2001', url: 'https://x.com/pine/status/2001' };
  // Found on a later look: that post.
  let looks = 0;
  const later = afterRefusal(site, 'Whoops!', async () => ((looks += 1) < 2 ? 'unknown' : found));
  assert.deepEqual(await withTime(later), found);
  // Not there on the last look: the site's words.
  await assert.rejects(withTime(afterRefusal(site, 'Whoops!', async () => null)), (error: SocialSendError) => !error.unsure && error.message === "X didn't post it: Whoops!");
  // The last look can't say, even after one that said not there: it may be there, with what Check again asks with.
  let tries = 0;
  await assert.rejects(withTime(afterRefusal(site, 'Your post was sent. View', async () => ((tries += 1) === 1 ? null : 'unknown'), undefined, 'ref-1')), (error: SocialSendError) => error.unsure === true && error.ref === 'ref-1' && /X said "Your post was sent\. View"/.test(error.message));
});

/** Runs a flow that waits between looks to its end on a clock the test moves (node's mocked timers), a second at a time. */
async function withTime<T>(work: Promise<T>): Promise<T> {
  let done = false;
  work.then(
    () => (done = true),
    () => (done = true)
  );
  for (let spent = 0; spent < 60_000 && !done; spent += 1000) {
    for (let i = 0; i < 12; i += 1) await new Promise<void>((resolve) => setImmediate(resolve));
    if (!done) mock.timers.tick(1000);
  }
  return work;
}

test("an id a network gave counts only as a string with something in it; a list counts only when every entry is an object", () => {
  assert.equal(idIn('2001'), '2001');
  assert.equal(idIn(''), '');
  assert.equal(idIn('  '), '');
  assert.equal(idIn(2001), '');
  assert.equal(idIn(undefined), '');
  assert.equal(idIn(null), '');
  assert.equal(allRows([{}, { id: '1' }]), true);
  assert.equal(allRows([]), true);
  assert.equal(allRows([{}, null]), false);
  assert.equal(allRows(['2001']), false);
  assert.equal(allRows([[1]]), false);
});
