// The rules round 10 added to Social's posting through a network's website
// and its API (src/lib/social/web/site.ts, connectors/types.ts), on their
// own: a list read tells a post scrolled out of sight from one taken away by
// where the page drew it, a scroll counts only for the read right after it,
// and a post found must still be on the page; "didn't post it" needs every
// look at the list to say the post isn't there; an alert with the words of a
// toast that links is never a refusal; and a network's list reaches back only
// once a page past its first older post holds only older ones, every row with
// its id. The flows that use them are tested in socialWebChecks, socialWebX and
// socialApiFind.

import { after, before, mock, test } from 'node:test';
import assert from 'node:assert/strict';
import { afterRefusal, CLOCK_ALLOWANCE, ListSeen, lookIn, messagesIn, REFUSAL_LOOKS, type ListedPost, type SiteFlow } from '@/lib/social/web/site';
import { readSince, SocialSendError, type ListPage, type Published } from '@/lib/social/connectors/types';
import type { PageState } from '@/lib/social/web/protocol';

const post = (id: string, extra: Partial<ListedPost> = {}): ListedPost => ({ id, postedAt: 1000, pinned: false, text: id, ...extra });
/** A post as the page drew it: `top` to `bottom` in the window's pixels. */
const at = (id: string, top: number, bottom: number) => post(id, { top, bottom } as Partial<ListedPost>);

before(() => mock.timers.enable({ apis: ['setTimeout'] }));
after(() => mock.timers.reset());

test("the audit's case: a post that stays on the first read after a scroll and leaves on a later one, with no scroll between, was taken away (round 10)", () => {
  // Without places, as a page that gives none: round 9 kept the scroll for every read after it.
  const plain = new ListSeen<ListedPost>();
  plain.take([post('new'), post('older')]);
  plain.scroll();
  assert.equal(plain.take([post('new'), post('older'), post('oldest')]), 1);
  // Gone a read later, with no scroll since: taken away, and no longer listed.
  assert.equal(plain.take([post('older'), post('oldest')]), 1);
  assert.deepEqual(plain.taken().map((entry) => entry.id), ['new']);
  assert.deepEqual(plain.posts().map((entry) => entry.id), ['older', 'oldest']);
  // With places: the read before showed it in the window, so it didn't go out of sight.
  const placed = new ListSeen<ListedPost>();
  placed.take([at('new', 100, 400), at('older', 400, 700)]);
  placed.scroll();
  placed.take([at('new', 20, 320), at('older', 320, 620), at('oldest', 620, 900)]);
  assert.equal(placed.take([at('older', 320, 620), at('oldest', 620, 900)]), 1);
  assert.deepEqual(placed.taken().map((entry) => entry.id), ['new']);
});

test('a post leaves the list out of sight only when the read before drew it wholly above the window, or, with no place given, in the read right after a scroll from above the first post still listed (round 10)', () => {
  // Drawn wholly above the window, then gone: out of sight, still listed.
  const above = new ListSeen<ListedPost>();
  above.take([at('a', -500, -10), at('b', -10, 300)]);
  assert.equal(above.take([at('b', -10, 300)]), 0);
  assert.deepEqual(above.posts().map((entry) => entry.id), ['a', 'b']);
  assert.deepEqual(above.taken(), []);
  // Partly in the window, then gone, even right after a scroll: taken away.
  const inView = new ListSeen<ListedPost>();
  inView.take([at('a', -100, 5), at('b', 5, 300)]);
  inView.scroll();
  assert.equal(inView.take([at('b', -600, -300), at('c', -300, 400)]), 2);
  assert.deepEqual(inView.taken().map((entry) => entry.id), ['a']);
  // Below a post still listed, never out of sight, wherever it was.
  const below = new ListSeen<ListedPost>();
  below.take([at('a', -900, -600), at('b', -600, -300)]);
  assert.equal(below.take([at('a', -900, -600)]), 1);
  assert.deepEqual(below.taken().map((entry) => entry.id), ['b']);
  // No places: the read right after a scroll may find posts gone above the first still listed; the next can't.
  const plain = new ListSeen<ListedPost>();
  plain.take([post('a'), post('b'), post('c')]);
  plain.scroll();
  assert.equal(plain.take([post('b'), post('c'), post('d')]), 1);
  assert.deepEqual(plain.taken(), []);
  assert.equal(plain.take([post('c'), post('d')]), 1);
  assert.deepEqual(plain.taken().map((entry) => entry.id), ['b']);
  // A read that couldn't be made doesn't use up the scroll.
  const quiet = new ListSeen<ListedPost>();
  quiet.take([post('a'), post('b')]);
  quiet.scroll();
  assert.equal(quiet.take(null), null);
  assert.equal(quiet.take([post('b')]), 0);
  assert.deepEqual(quiet.taken(), []);
});

test('the posts a list still shows are the ones its last read showed; a post found among the others went out of sight and may have been taken away since, so it is never the answer (round 10)', () => {
  const sent = Date.UTC(2026, 11, 4, 12);
  const own = () => true;
  const mine = { id: 'mine', text: 'Launch day is here', postedAt: sent + 5000, pinned: false };
  const older = { id: 'older', text: 'An older post', postedAt: sent - 86_400_000, pinned: false };
  assert.equal(lookIn([mine, older], 'Launch day is here', sent, own, { shown: ['mine', 'older'] }), mine);
  assert.equal(lookIn([mine, older], 'Launch day is here', sent, own, { shown: ['older'] }), 'unknown');
  assert.equal(lookIn([mine, older], 'Launch day is here', sent, own, { shown: [] }), 'unknown');
  // A list read with no last read named answers as before; "not there" doesn't need the post shown.
  assert.equal(lookIn([mine, older], 'Launch day is here', sent, own), mine);
  assert.equal(lookIn([older], 'Launch day is here', sent, own, { shown: [] }), null);
  const seen = new ListSeen<ListedPost>();
  seen.take([post('a'), post('b')]);
  seen.scroll();
  seen.take([post('c')]);
  assert.deepEqual(seen.shown(), ['c']);
  assert.ok(CLOCK_ALLOWANCE > 0);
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

test("the audit's case: a site's words are \"didn't post it\" only when every look at the list reads the post as not there; one look that can't tell leaves it unsure (round 10)", async () => {
  const site = { network: 'x', name: 'X', home: 'https://x.com/home', signIn: 'https://x.com/i/flow/login' } as SiteFlow;
  const found: Published = { remoteId: '2001', url: 'https://x.com/pine/status/2001' };
  const looks = (answers: Array<Published | null | 'unknown'>) => {
    let index = 0;
    return async () => answers[Math.min(index++, answers.length - 1)];
  };
  assert.equal(REFUSAL_LOOKS, 3);
  // Two looks that couldn't tell, then one that read it as not there: round 9 took the last look alone.
  await assert.rejects(withTime(afterRefusal(site, 'Your post was sent. View', looks(['unknown', 'unknown', null]), undefined, 'ref-1')), (error: SocialSendError) => error.unsure === true && error.ref === 'ref-1');
  await assert.rejects(withTime(afterRefusal(site, 'Whoops!', looks([null, 'unknown', null]))), (error: SocialSendError) => error.unsure === true && !/didn't post it/.test(error.message));
  await assert.rejects(withTime(afterRefusal(site, 'Whoops!', looks([null, null, 'unknown']))), (error: SocialSendError) => error.unsure === true);
  // Every look not there: the site's words.
  let asked = 0;
  await assert.rejects(
    withTime(afterRefusal(site, 'Whoops!', async () => {
      asked += 1;
      return null;
    })),
    (error: SocialSendError) => !error.unsure && error.message === "X didn't post it: Whoops!"
  );
  assert.equal(asked, 3);
  // Found on any look: that post, even after looks that said not there.
  assert.deepEqual(await withTime(afterRefusal(site, 'Whoops!', looks([null, null, found]))), found);
});

const page = (toast: PageState['toast'], alerts: string[] = []) =>
  ({ url: 'https://x.com/compose/post', ready: 'complete', visibility: 'visible', automated: false, signedIn: true, handle: 'pine', locked: false, composer: true, inDialog: true, text: 'Launch day', postButton: 'enabled', attached: 0, uploading: false, alerts, toast, width: 1000, height: 760 }) as PageState;

test("the audit's case: an alert with the words of a toast that links (X's \"Your post was sent. View\" in both) is never words of refusal (round 10)", () => {
  assert.deepEqual(messagesIn(page({ text: 'Your post was sent. View', status: '', href: '', linked: true }, ['Your post was sent. View'])), []);
  assert.deepEqual(messagesIn(page({ text: 'Your post was sent. View', status: '2001', href: '/pine/status/2001' }, ['Your post was sent. View'])), []);
  // Other alerts beside it still count, and a toast with no link still does.
  assert.deepEqual(messagesIn(page({ text: 'Your post was sent. View', status: '', href: '', linked: true }, ['Something went wrong'])), ['Something went wrong']);
  assert.deepEqual(messagesIn(page({ text: 'Whoops! You already said that.', status: '', href: '' }, ['Whoops! You already said that.'])), ['Whoops! You already said that.', 'Whoops! You already said that.']);
});

/** A network's list as pages of rows ({ id, at }: its id, and when it was made), each saying whether more follow. */
function pagesOf(pages: Array<{ rows: unknown[]; more: boolean }>) {
  const asked: Array<string | undefined> = [];
  const page = async (next: string | undefined): Promise<ListPage | null> => {
    asked.push(next);
    const index = next === undefined ? 0 : Number(next);
    const found = pages[index] ?? { rows: [], more: false };
    return { rows: found.rows, next: found.more ? String(index + 1) : undefined };
  };
  return { page, asked };
}

type Row = { id?: string; at: number | null; repost?: boolean };
const read = (pages: Array<{ rows: unknown[]; more: boolean }>, extra: { toEnd?: boolean; pages?: number } = {}) => {
  const list = pagesOf(pages);
  return readSince<Row>({ since: 100, madeAt: (row) => row.at, id: (row) => row.id ?? '', skip: (row) => !!row.repost, page: list.page, ...extra }).then((listed) => ({ ...listed, items: listed.items.map((row) => row.id), asked: list.asked.length }));
};

test("a network's list reaches back only once a page past its first older post holds only older ones, every row on every page a post with its id; a network that doesn't say how it orders its list is read to its end (round 10)", async () => {
  // Reached back on the first page, the second only older: whole, after that one page more.
  assert.deepEqual(await read([{ rows: [{ id: 'new', at: 200 }, { id: 'old', at: 50 }], more: true }, { rows: [{ id: 'older', at: 40 }], more: true }]), { items: ['new'], whole: true, asked: 2 });
  // The page past it holds a post made since: not newest first, so the list says nothing.
  assert.deepEqual(await read([{ rows: [{ id: 'old', at: 50 }], more: true }, { rows: [{ id: 'new', at: 200 }], more: false }]), { items: [], whole: false, asked: 2 });
  // Or one with no time: it may be new.
  assert.equal((await read([{ rows: [{ id: 'old', at: 50 }], more: true }, { rows: [{ id: 'when', at: null }], more: false }])).whole, false);
  // An older row without its id, on the page that reached back or the page past it: not a post, so nothing.
  assert.equal((await read([{ rows: [{ id: 'new', at: 200 }, { at: 50 }], more: false }])).whole, false);
  assert.equal((await read([{ rows: [{ id: 'old', at: 50 }], more: true }, { rows: [{ at: 40 }], more: false }])).whole, false);
  // A row that isn't an object, a page that isn't a list: nothing.
  assert.equal((await read([{ rows: [{ id: 'new', at: 200 }, null], more: false }])).whole, false);
  assert.equal((await readSince<Row>({ since: 100, madeAt: (row) => row.at, id: (row) => row.id ?? '', page: async () => null })).whole, false);
  assert.equal((await readSince<Row>({ since: 100, madeAt: (row) => row.at, id: (row) => row.id ?? '', page: async () => ({ rows: {} }) })).whole, false);
  // A list that ends: whole, whether it reached back or not; one still going after the pages allowed: not.
  assert.deepEqual(await read([{ rows: [{ id: 'new', at: 200 }], more: false }]), { items: ['new'], whole: true, asked: 1 });
  assert.equal((await read([{ rows: [{ id: 'new', at: 200 }], more: true }], { pages: 1 })).whole, false);
  // Newer posts below an older one on the same page (one kept on top) are still read.
  assert.deepEqual(await read([{ rows: [{ id: 'pinned', at: 10 }, { id: 'new', at: 200 }], more: true }, { rows: [{ id: 'old', at: 50 }], more: false }]), { items: ['new'], whole: true, asked: 2 });
  // A repost left out (`skip`) still needs its id, and says nothing of where the list ends.
  assert.equal((await read([{ rows: [{ id: 'new', at: 200 }, { at: 50, repost: true }], more: false }])).whole, false);
  assert.deepEqual(await read([{ rows: [{ id: 'new', at: 200 }, { id: 'shared', at: 50, repost: true }], more: true }, { rows: [{ id: 'old', at: 50 }], more: true }, { rows: [{ id: 'older', at: 40 }], more: true }]), { items: ['new'], whole: true, asked: 3 });
  // To the end: the post past an older one is found, and only the list's end makes it whole.
  assert.deepEqual(await read([{ rows: [{ id: 'old', at: 50 }], more: true }, { rows: [{ id: 'new', at: 200 }], more: false }], { toEnd: true }), { items: ['new'], whole: true, asked: 2 });
  assert.equal((await read([{ rows: [{ id: 'old', at: 50 }], more: true }, { rows: [{ id: 'older', at: 40 }], more: true }], { toEnd: true, pages: 2 })).whole, false);
});
