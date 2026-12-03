// The rules every network's website flow answers by when it reads a page
// (src/lib/social/web/site.ts): when a list has ended, when a site's toast is
// the new post's, and whether the post box holds the post's pictures. Each
// is asked of the page as the reader describes it, with nothing assumed for
// what the page leaves unsaid.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SocialSendError } from '@/lib/social/connectors/types';
import { CLOCK_ALLOWANCE, holdsFiles, listEnded, newToast, type SiteFlow } from '@/lib/social/web/site';
import type { PageState } from '@/lib/social/web/protocol';

const page = (extra: Partial<PageState>) =>
  ({ url: 'https://www.threads.com/@pine', ready: 'complete', visibility: 'visible', automated: false, signedIn: true, handle: 'pine', locked: false, composer: false, inDialog: false, text: '', postButton: null, attached: 0, uploading: false, alerts: [], toast: null, width: 1000, height: 760, ...extra }) as PageState;

const SITE: SiteFlow = { network: 'threads', name: 'Threads', home: 'https://www.threads.com/', signIn: 'https://www.threads.com/login' };

test("a page says its list ended only in so many words: at its bottom, nothing over it, nothing loading; a page that leaves one unsaid says nothing", () => {
  assert.equal(listEnded(page({ atBottom: true, covered: false, loadingMore: false })), true);
  assert.equal(listEnded(page({ atBottom: true, loadingMore: false })), false, 'nothing said about a dialog over it');
  assert.equal(listEnded(page({ atBottom: true, covered: false })), false, 'nothing said about loading more');
  assert.equal(listEnded(page({ covered: false, loadingMore: false })), false, 'nothing said about its bottom');
  assert.equal(listEnded(page({ atBottom: true, covered: true, loadingMore: false })), false);
  assert.equal(listEnded(page({ atBottom: true, covered: false, loadingMore: true })), false);
  assert.equal(listEnded(null), false);
});

test("a toast is the new post's only when no look before the click showed it, and, where its id carries a time, the post was made since the press", () => {
  const pressedAt = Date.UTC(2026, 11, 3, 12);
  const toast = (status: string) => page({ toast: { text: 'Posted. View', status, href: `/@pine/post/${status}` } });
  const madeAt = (id: string) => Number(id);
  // Made since the press, and new: it.
  assert.equal(newToast(toast(String(pressedAt + 2000)), new Set(), pressedAt, madeAt), String(pressedAt + 2000));
  // Up before the click: never, however new its post.
  assert.equal(newToast(toast(String(pressedAt + 2000)), new Set([String(pressedAt + 2000)]), pressedAt, madeAt), '');
  // A post from before the press, give or take the clocks: never.
  assert.equal(newToast(toast(String(pressedAt - CLOCK_ALLOWANCE - 1000)), new Set(), pressedAt, madeAt), '');
  assert.equal(newToast(toast(String(pressedAt - CLOCK_ALLOWANCE + 1000)), new Set(), pressedAt, madeAt), String(pressedAt - CLOCK_ALLOWANCE + 1000));
  // An id that carries no time to go by (a Pin's): new is enough.
  assert.equal(newToast(toast('300001'), new Set(), pressedAt), '300001');
  assert.equal(newToast(toast('300001'), new Set(['300001']), pressedAt), '');
  // No toast, or one without a link: nothing.
  assert.equal(newToast(page({}), new Set(), pressedAt, madeAt), '');
  assert.equal(newToast(page({ toast: { text: 'Something went wrong', status: '', href: '' } }), new Set(), pressedAt, madeAt), '');
  assert.equal(newToast(null, new Set(), pressedAt, madeAt), '');
});

test("the post box holds the post's pictures, and only the post's: exactly as many as the post has (round 8)", () => {
  const refused = (state: PageState | null, files: number) => {
    try {
      holdsFiles(SITE, state, files);
      return '';
    } catch (error) {
      assert.ok(error instanceof SocialSendError && error.retry && !error.unsure);
      return error.message;
    }
  };
  assert.equal(refused(page({ attached: 0 }), 0), '');
  assert.equal(refused(page({ attached: 2 }), 2), '');
  assert.match(refused(page({ attached: 1 }), 0), /picture or video the post doesn't have/);
  assert.match(refused(page({ attached: 0 }), 1), /lost some of the post's pictures/);
  assert.match(refused(null, 1), /lost some of the post's pictures/);
  // The audit's cases: two asked for, none or one in the box (one of them perhaps a draft's), or one too many.
  assert.match(refused(page({ attached: 0 }), 2), /lost some of the post's pictures/);
  assert.match(refused(page({ attached: 1 }), 2), /lost some of the post's pictures/);
  assert.match(refused(page({ attached: 3 }), 2), /picture or video the post doesn't have/);
});
