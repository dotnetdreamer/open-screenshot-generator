// The rules round 11 added to Social's posting through a network's website
// and its API (src/lib/social/web/site.ts, connectors/types.ts), on their
// own: a line that only says a linked toast's words again is never a
// refusal, nor is anything said once a toast that links has shown after the
// click; a file still on its way is never in; and a network's list is read
// only page by page further on, never from a page given again. The flows that
// use them are tested in socialWebChecks, socialWebX and socialApiFind.

import { after, before, mock, test } from 'node:test';
import assert from 'node:assert/strict';
import { afterRefusal, holdsFiles, linkedSaid, messagesIn, messageWords, PressWords, refusalIn, type SiteFlow } from '@/lib/social/web/site';
import { readSince, SocialSendError, type ListPage } from '@/lib/social/connectors/types';
import type { PageState } from '@/lib/social/web/protocol';

before(() => mock.timers.enable({ apis: ['setTimeout'] }));
after(() => mock.timers.reset());

const site = { network: 'x', name: 'X', home: 'https://x.com/home', signIn: 'https://x.com/i/flow/login' } as SiteFlow;

const page = (toast: PageState['toast'], alerts: string[] = [], extra: Partial<PageState> = {}) =>
  ({ url: 'https://x.com/compose/post', ready: 'complete', visibility: 'visible', automated: false, signedIn: true, handle: 'pine', locked: false, composer: true, inDialog: true, text: 'Launch day', postButton: 'enabled', attached: 0, uploading: false, alerts, toast, width: 1000, height: 760, ...extra }) as PageState;

const sentToast = { text: 'Your post was sent. View', status: '', href: '', linked: true };

test("the audit's case: an alert that says a linked toast's words again without its link (\"Your post was sent.\" beside \"Your post was sent. View\") is never words of refusal (round 11)", () => {
  // Round 10 left it out only with the very same words.
  assert.deepEqual(messagesIn(page(sentToast, ['Your post was sent.'])), []);
  // Told apart by its words only: case, stops and spaces aside, in their order, whole words.
  assert.equal(messageWords('  Your POST was sent!  View '), 'your post was sent view');
  assert.deepEqual(messagesIn(page(sentToast, ['your post  was SENT'])), []);
  assert.deepEqual(messagesIn(page(sentToast, ['post'])), []);
  assert.deepEqual(messagesIn(page({ text: 'Posted. View', status: 'DPOST1', href: '/@pine/post/DPOST1' }, ['Post'])), ['Post']);
  assert.deepEqual(messagesIn(page(sentToast, ['sent your post'])), ['sent your post']);
  // Other words beside it are still the site's: a refusal can come with a linked toast.
  assert.deepEqual(messagesIn(page(sentToast, ['Your post was sent. Something went wrong'])), ['Your post was sent. Something went wrong']);
  // Said again after the toast has gone: the words of every linked toast the press's looks saw count (`echoes`).
  assert.deepEqual(messagesIn(page(null, ['Your post was sent.']), [linkedSaid(page(sentToast))]), []);
  assert.deepEqual(messagesIn(page({ text: 'Your post was sent.', status: '', href: '' }), ['your post was sent view']), []);
  assert.deepEqual(messagesIn(page(null, ['Your post was sent.'])), ['Your post was sent.']);
  // A toast with no link and no linked toast seen: words, as before.
  assert.equal(refusalIn(page({ text: 'Whoops! You already said that.', status: '', href: '' }), new Set()), 'Whoops! You already said that.');
});

test("PressWords: words shown before the click are never the site's answer; after it, a linked toast's words said again never are, and a toast that links shown after the click may be about the press unless the post it links to was made before it (round 11)", () => {
  const pressedAt = Date.UTC(2026, 11, 4, 12);
  const madeAt = (id: string) => Number(id);
  const words = new PressWords(madeAt);
  // Before the click: an alert already up, and a toast linking to an earlier post.
  assert.equal(words.look(page({ text: 'Your post was sent. View', status: String(pressedAt - 600_000), href: '/x' }, ['Something went wrong'])), '');
  words.click(pressedAt);
  // After it: the same alert is no answer, and the same toast is no news.
  assert.equal(words.look(page({ text: 'Your post was sent. View', status: String(pressedAt - 600_000), href: '/x' }, ['Something went wrong'])), '');
  assert.equal(words.linkedSince, false);
  // A toast linking to another post made before the press: about that post, not this press.
  words.look(page({ text: 'Your post was sent. View', status: String(pressedAt - 120_000), href: '/y' }));
  assert.equal(words.linkedSince, false);
  // Its words said again in an alert: no answer either.
  assert.equal(words.look(page(null, ['Your post was sent.'])), '');
  // New words after the click: the site's answer.
  assert.equal(words.look(page(null, ['Whoops! You already said that.'])), 'Whoops! You already said that.');
  // A toast that links with no post the app can date, new after the click: it may be about this press.
  words.look(page(sentToast));
  assert.equal(words.linkedSince, true);
  // One linking to a post made since the press: about it too.
  const since = new PressWords(madeAt);
  since.click(pressedAt);
  since.look(page({ text: 'Your post was sent. View', status: String(pressedAt + 2000), href: '/z' }));
  assert.equal(since.linkedSince, true);
  // Without a clock for the site's ids (Facebook), any new toast that links counts.
  const undated = new PressWords();
  undated.click(pressedAt);
  undated.look(page({ text: 'Your post is now published. View', status: 'pfbid0', href: '/p' }));
  assert.equal(undated.linkedSince, true);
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

test("a toast that links, shown after the click, leaves the site's words of refusal unsure however many looks miss the post: the list may only be slow (round 11)", async () => {
  await assert.rejects(withTime(afterRefusal(site, 'Something went wrong', async () => null, undefined, 'ref-1', true)), (error: SocialSendError) => error.unsure === true && error.ref === 'ref-1');
  // Without one, every look missing the post is the site's own "no", as in round 10.
  await assert.rejects(withTime(afterRefusal(site, 'Something went wrong', async () => null)), (error: SocialSendError) => !error.unsure && error.message === "X didn't post it: Something went wrong");
});

test("the audit's case: a file the site is still sending is never in: the last look before a press needs every one of the post's files in and none on its way (round 11)", () => {
  assert.doesNotThrow(() => holdsFiles(site, page(null, [], { attached: 1 }), 1));
  assert.throws(() => holdsFiles(site, page(null, [], { attached: 1, uploading: true }), 1), (error: SocialSendError) => error.retry === true && !error.unsure && /still taking/.test(error.message));
  assert.throws(() => holdsFiles(site, page(null, [], { attached: 0 }), 1), (error: SocialSendError) => error.retry === true && /lost some/.test(error.message));
  assert.throws(() => holdsFiles(site, page(null, [], { attached: 2 }), 1), (error: SocialSendError) => error.retry === true && /an earlier draft's/.test(error.message));
});

/** A network's list as the test serves it: each call's page, by its number, with the next page it names. */
function served(pages: Array<{ rows: unknown[]; next?: string }>) {
  let calls = 0;
  const asked: Array<string | undefined> = [];
  const page = async (next: string | undefined): Promise<ListPage | null> => {
    asked.push(next);
    const found = pages[Math.min(calls, pages.length - 1)];
    calls += 1;
    return { rows: found.rows, next: found.next };
  };
  return { page, asked };
}

type Row = { id?: string; at: number | null; repost?: boolean };
const read = (pages: Array<{ rows: unknown[]; next?: string }>, extra: { toEnd?: boolean; pages?: number } = {}) => {
  const list = served(pages);
  return readSince<Row>({ since: 100, madeAt: (row) => row.at, id: (row) => row.id ?? '', skip: (row) => !!row.repost, page: list.page, ...extra }).then((listed) => ({ ...listed, items: listed.items.map((row) => row.id), asked: list.asked.length }));
};

test("the audit's case: a network that gives its first page's older post and its next page again says nothing of where its list ends; every page must be one further on (round 11)", async () => {
  const first = { rows: [{ id: 'new', at: 200 }, { id: 'old', at: 50 }], next: 'A' };
  // The audit's case: the page past is the first page's older post, with the same next page (round 10: whole).
  assert.deepEqual(await read([first, { rows: [{ id: 'old', at: 50 }], next: 'A' }]), { items: ['new'], whole: false, asked: 2 });
  // The first page given again whole, or its next page one already asked for.
  assert.equal((await read([first, first])).whole, false);
  assert.equal((await read([first, { rows: [{ id: 'older', at: 40 }], next: 'A' }])).whole, false);
  // A post twice on one page.
  assert.equal((await read([{ rows: [{ id: 'new', at: 200 }, { id: 'new', at: 200 }], next: undefined }])).whole, false);
  // A page given again that ends the list (a network that reads to its end, Pinterest, or one with no older posts, X).
  assert.equal((await read([{ rows: [{ id: 'new', at: 200 }], next: 'A' }, { rows: [{ id: 'new', at: 200 }] }], { toEnd: true })).whole, false);
  // A page further on, with older posts only and a next page of its own: whole, as in round 10.
  assert.deepEqual(await read([first, { rows: [{ id: 'older', at: 40 }], next: 'B' }]), { items: ['new'], whole: true, asked: 2 });
});

test("the page past the first older post must hold one of the account's own older posts: a page with none (empty, or only reposts) shows nothing of their order, and the next one is read (round 11)", async () => {
  const first = { rows: [{ id: 'new', at: 200 }, { id: 'old', at: 50 }], next: 'A' };
  // Empty, then one further on with an older post: whole after the third.
  assert.deepEqual(await read([first, { rows: [], next: 'B' }, { rows: [{ id: 'older', at: 40 }], next: 'C' }]), { items: ['new'], whole: true, asked: 3 });
  // Only a repost (which may be any post, listed by when it was reposted), then a post made since: not newest first.
  assert.deepEqual(await read([first, { rows: [{ id: 'shared', at: 10, repost: true }], next: 'B' }, { rows: [{ id: 'later', at: 300 }], next: 'C' }]), { items: ['new'], whole: false, asked: 3 });
  // A repost of a post the list showed is no repeat: reposts count only for their shape and id.
  assert.deepEqual(await read([first, { rows: [{ id: 'new', at: 400, repost: true }, { id: 'older', at: 40 }], next: 'B' }]), { items: ['new'], whole: true, asked: 2 });
  // Empty pages to the last one allowed: not whole.
  assert.equal((await read([first, { rows: [], next: 'B' }, { rows: [], next: 'C' }], { pages: 3 })).whole, false);
});
