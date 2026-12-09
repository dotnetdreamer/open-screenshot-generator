// Every store request Growth makes for a check goes out with the check's Stop
// signal, so Stop cancels a request the store hasn't answered and lets go of
// an answer half read (the eighth audit's sweep). Before it, none of these
// requests had the signal, so each noticed Stop only after its whole answer.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fetchAppStorePage } from '@/lib/growth/appStorePage';
import { readCaption, recognizeText } from '@/lib/growth/captions';
import { fetchChart, lookupChartFacts } from '@/lib/growth/charts';
import { lockOptions } from '@/lib/growth/http';
import { lookupApp } from '@/lib/growth/itunes';
import { isDiscovering, runDiscovery } from '@/lib/growth/keywordDiscovery';
import { checkKeywords, checkKeywordsIfWaiting, isCheckingKeywords, isKeywordListWaiting, keywordCheckState, onKeywordsChange, stopKeywordCheck } from '@/lib/growth/keywordWatch';
import type { KeywordList } from '@/lib/growth/keywords';
import { fetchPlayPage } from '@/lib/growth/playPage';
import { refreshPopularity } from '@/lib/growth/popularityWatch';
import { fetchReviewPage } from '@/lib/growth/publicReviews';
import { writeReviewSummary } from '@/lib/growth/reviewSummary';
import { checkRivals, checkRivalsIfDue, isCheckingRivals, isRivalListDue, onRivalsChange, rivalCheckState, stopRivalCheck } from '@/lib/growth/rivalWatch';
import { findRivals, lookupStorefronts, type RivalList } from '@/lib/growth/rivals';
import { IDLE_STATUS, exclusiveSync, isSyncing, stopAppSync } from '@/lib/growth/sync';
import { noteUserStop, resetUserStops } from '@/lib/growth/userStops';

test('each store request carries the Stop signal it was given', async () => {
  const asked: Array<{ url: string; signal: AbortSignal | null | undefined }> = [];
  const root = globalThis as unknown as { window?: unknown };
  root.window = {
    fetch: async (url: string, init: RequestInit = {}) => {
      asked.push({ url, signal: init.signal });
      // An empty list from the lookup and the search, a 404 from everything else.
      if (/itunes\.apple\.com\/(lookup|search)\?/.test(url)) return new Response(JSON.stringify({ resultCount: 0, results: [] }), { status: 200 });
      return new Response('', { status: 404 });
    },
  };
  // The lookup and Google Play each keep a pace between requests; the clock
  // moves a minute before each call so none of them waits for its turn.
  const realNow = Date.now;
  let skipped = 0;
  Date.now = () => realNow() + skipped;
  const next = () => (skipped += 60_000);
  const stop = new AbortController();
  const { signal } = stop;
  try {
    next();
    assert.equal(await lookupApp('1', 'US', signal), null);
    next();
    assert.equal(await lookupChartFacts('1', 'US', signal), null);
    next();
    await assert.rejects(fetchChart({ store: 'appstore', country: 'US', category: 'all', kind: 'free' }, { signal }), /HTTP 404/);
    next();
    assert.equal((await lookupStorefronts(['1'], 'US', { signal })).size, 0);
    next();
    assert.deepEqual((await findRivals('ludo', { territory: 'US', signal })).candidates, []);
    next();
    assert.deepEqual(await fetchReviewPage('1', 'US', 1, signal), []);
    next();
    assert.equal(await fetchPlayPage('com.example.notes', 'US', { signal }), null);
    next();
    await assert.rejects(readCaption('https://is1-ssl.mzstatic.com/image/thumb/a/b/c/392x696bb.png', 'US', signal), /HTTP 404/);
  } finally {
    Date.now = realNow;
    delete root.window;
  }
  const which = asked.map(({ url }) => new URL(url).hostname + new URL(url).pathname.replace(/\/(id=)?\d+\b.*$/, '/...'));
  assert.equal(asked.length, 8, which.join('\n'));
  for (const [index, request] of asked.entries()) assert.equal(request.signal, signal, `no Stop signal on ${which[index]}`);
});

// --- what Stop can't cancel, it stops waiting for (the eighth audit's review) ---

/** Settles to the error's name, "done", or "still waiting" after `ms`. */
function within(work: Promise<unknown>, ms: number): Promise<string> {
  return Promise.race([
    work.then(
      () => 'done',
      (error: Error) => error?.name ?? String(error)
    ),
    new Promise<string>((resolve) => setTimeout(() => resolve('still waiting'), ms)),
  ]);
}

/** Holds a Web Lock, as another window running the same work does, until the returned function is called. */
async function holdLock(name: string): Promise<() => void> {
  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  let taken = () => {};
  const granted = new Promise<void>((resolve) => (taken = resolve));
  void navigator.locks.request(name, () => {
    taken();
    return held;
  });
  await granted;
  return release;
}

test('a run waiting for another window to let go of its lock ends at Stop, never once that window is done', async () => {
  // How each run asks: a signal only with a wait, since the API refuses one beside ifAvailable.
  const stop = new AbortController();
  assert.deepEqual(lockOptions(true, stop.signal), { signal: stop.signal });
  assert.deepEqual(lockOptions(false, stop.signal), { ifAvailable: true });
  assert.deepEqual(lockOptions(undefined), { ifAvailable: true });
  assert.deepEqual(lockOptions(true), {});

  const releases = await Promise.all(['osg-growth-keyword-discovery', 'osg-growth-keyword-check', 'osg-growth-rival-check'].map(holdLock));
  try {
    const discovery = new AbortController();
    const looking = runDiscovery('stop-owner', { wait: true, signal: discovery.signal });
    assert.equal(isDiscovering('stop-owner'), true);
    discovery.abort();
    assert.equal(await within(looking, 1_000), 'AbortError');
    assert.equal(isDiscovering('stop-owner'), false);

    const checking = checkKeywords('stop-owner', { wait: true });
    stopKeywordCheck('stop-owner');
    assert.equal(await within(checking, 1_000), 'AbortError');
    assert.equal(isCheckingKeywords('stop-owner'), false);

    const rivals = checkRivals('stop-owner', { wait: true });
    stopRivalCheck('stop-owner');
    assert.equal(await within(rivals, 1_000), 'AbortError');
    assert.equal(isCheckingRivals('stop-owner'), false);
  } finally {
    for (const release of releases) release();
  }
});

test('an Apple Ads popularity refresh waiting for another window ends at Stop', async () => {
  // Connected, in the desktop app: what refreshPopularity asks before its lock.
  const setup = { key: { clientId: 'SEARCHADS.x', teamId: 'SEARCHADS.x', keyId: 'k', privateKeyPem: 'not read here' }, account: { id: '1', name: 'Test', roles: ['Read Only'] } };
  const root = globalThis as unknown as { window?: unknown };
  root.window = {
    __TAURI_INTERNALS__: { invoke: () => new Promise(() => undefined) },
    localStorage: { getItem: () => JSON.stringify(setup), setItem: () => undefined, removeItem: () => undefined },
    addEventListener: () => undefined,
  };
  const release = await holdLock('osg-growth-popularity');
  try {
    const stop = new AbortController();
    const refreshing = refreshPopularity({ countries: ['US'], terms: ['ludo'], wait: true, signal: stop.signal });
    stop.abort();
    assert.equal(await within(refreshing, 1_000), 'AbortError');
  } finally {
    release();
    delete root.window;
  }
});

test('a check waiting its turn behind another ends with it at Stop, and a caller stopped while it waited never starts', async () => {
  const releases = await Promise.all(['osg-growth-keyword-check', 'osg-growth-rival-check'].map(holdLock));
  try {
    // The first waits for the lock, the second for the first: a keyword or a
    // country added during a check. Before, the second searched after Stop.
    const first = checkKeywords('queue-owner', { wait: true });
    const second = checkKeywords('queue-owner', { wait: true });
    stopKeywordCheck('queue-owner');
    assert.deepEqual(await Promise.all([within(first, 1_000), within(second, 1_000)]), ['AbortError', 'AbortError']);
    assert.equal(isCheckingKeywords('queue-owner'), false);

    // A check of one app first, so the whole list's check waits behind it
    // rather than joining it.
    const firstRivals = checkRivals('queue-owner', { wait: true, only: ['1'] });
    const secondRivals = checkRivals('queue-owner', { wait: true });
    stopRivalCheck('queue-owner');
    assert.deepEqual(await Promise.all([within(firstRivals, 1_000), within(secondRivals, 1_000)]), ['AbortError', 'AbortError']);
    assert.equal(isCheckingRivals('queue-owner'), false);

    const gone = new AbortController();
    gone.abort();
    assert.equal(await within(checkKeywords('queue-owner', { wait: true, signal: gone.signal }), 1_000), 'AbortError');
    assert.equal(await within(checkRivals('queue-owner', { wait: true, signal: gone.signal }), 1_000), 'AbortError');
  } finally {
    for (const release of releases) release();
  }
});

test("a check waiting for another shows on its own list as waiting until Stop, and a free lock never shows a wait (ninth audit)", async () => {
  // Before, a check waiting for another window's had no state at all, so its
  // screen showed Check now and no Stop. The screens show Stop while their
  // list's state is there, and "Waiting for another check to finish" while it waits.
  const until = async (done: () => boolean) => {
    for (let tries = 0; tries < 200 && !done(); tries++) await new Promise((resolve) => setTimeout(resolve, 2));
    return done();
  };
  const kinds = [
    { name: 'keywords', lock: 'osg-growth-keyword-check', check: checkKeywords, stop: stopKeywordCheck, state: keywordCheckState, listen: onKeywordsChange },
    { name: 'competitors', lock: 'osg-growth-rival-check', check: checkRivals, stop: stopRivalCheck, state: rivalCheckState, listen: onRivalsChange },
  ] as const;
  for (const kind of kinds) {
    const release = await holdLock(kind.lock);
    try {
      const first = (kind.check as (owner: string, options: { wait?: boolean }) => Promise<unknown>)('wait-a', { wait: true });
      assert.ok(await until(() => kind.state('wait-a')?.waiting === true), `${kind.name}: no waiting state`);
      assert.deepEqual(kind.state('wait-a'), { owner: 'wait-a', done: 0, total: 0, waiting: true }, kind.name);
      // Another list's check waits too, and each list keeps its own state.
      const second = (kind.check as (owner: string, options: { wait?: boolean }) => Promise<unknown>)('wait-b', { wait: true });
      assert.ok(await until(() => kind.state('wait-b')?.waiting === true), `${kind.name}: no waiting state for the second list`);
      assert.equal(kind.state('wait-a')?.waiting, true, `${kind.name}: the first list lost its state`);
      // The background pass doesn't wait, so it shows nothing.
      assert.deepEqual(await (kind.check as (owner: string, options: { wait?: boolean }) => Promise<unknown>)('wait-c', {}), kind.name === 'keywords' ? { searches: 0, failed: 0, skipped: true } : { changes: [], countries: 0, failed: 0, failedStores: [], unreadable: false, skipped: true });
      assert.equal(kind.state('wait-c'), null, kind.name);
      kind.stop('wait-a');
      assert.equal(await within(first, 1_000), 'AbortError', kind.name);
      assert.equal(kind.state('wait-a'), null, `${kind.name}: the waiting state stayed after Stop`);
      assert.equal(kind.state('wait-b')?.waiting, true, `${kind.name}: Stop on one list ended the other's wait`);
      kind.stop('wait-b');
      assert.equal(await within(second, 1_000), 'AbortError', kind.name);
      assert.equal(kind.state('wait-b'), null, kind.name);
    } finally {
      release();
    }
    // With the lock free the check starts at once: no wait is ever shown. It
    // fails here on reading the list (there is no IndexedDB in these tests).
    // A lock let go is free a moment later, not at once.
    for (let tries = 0; tries < 200 && (await navigator.locks.query()).held?.some((lock) => lock.name === kind.lock); tries++) {
      await new Promise((resolve) => setTimeout(resolve, 2));
    }
    assert.ok(!(await navigator.locks.query()).held?.some((lock) => lock.name === kind.lock), `${kind.name}: the lock is still held`);
    const shown: string[] = [];
    const off = kind.listen((event: string) => {
      const state = kind.state('free-owner');
      if (event === 'progress' && state?.waiting) shown.push(JSON.stringify(state));
    });
    try {
      const outcome = await within((kind.check as (owner: string, options: { wait?: boolean }) => Promise<unknown>)('free-owner', { wait: true }), 2_000);
      assert.notEqual(outcome, 'still waiting', kind.name);
      assert.deepEqual(shown, [], `${kind.name}: a wait showed with the lock free`);
      assert.equal(kind.state('free-owner'), null, kind.name);
    } finally {
      off();
    }
  }
});

test('a check that waited says it starts once the other ends, and the state goes with it (tenth audit)', async () => {
  // Before, the screen said "Waiting for another check to finish" all through
  // the check's start, after the other had ended.
  const kinds = [
    { name: 'keywords', lock: 'osg-growth-keyword-check', check: checkKeywords, state: keywordCheckState, listen: onKeywordsChange },
    { name: 'competitors', lock: 'osg-growth-rival-check', check: checkRivals, state: rivalCheckState, listen: onRivalsChange },
  ] as const;
  for (const kind of kinds) {
    const release = await holdLock(kind.lock);
    const seen: string[] = [];
    const off = kind.listen((event: string) => {
      if (event !== 'progress') return;
      const state = kind.state('start-a');
      const shown = !state ? 'none' : state.waiting ? 'waiting' : state.starting ? 'starting' : `${state.done} of ${state.total}`;
      if (seen[seen.length - 1] !== shown) seen.push(shown);
    });
    try {
      const run = (kind.check as (owner: string, options: { wait?: boolean }) => Promise<unknown>)('start-a', { wait: true });
      for (let tries = 0; tries < 200 && kind.state('start-a')?.waiting !== true; tries++) await new Promise((resolve) => setTimeout(resolve, 2));
      assert.equal(kind.state('start-a')?.waiting, true, kind.name);
      release();
      // It then fails on reading the list: there is no IndexedDB in these tests.
      assert.notEqual(await within(run, 2_000), 'still waiting', kind.name);
      assert.deepEqual(seen, ['waiting', 'starting', 'none'], kind.name);
      assert.equal(kind.state('start-a'), null, kind.name);
    } finally {
      off();
      release();
    }
  }
});

test('discovery and a review summary asked for after Stop do nothing (the tenth audit\'s sweep)', async () => {
  // An abort listener hears only a Stop still to come: a run handed a signal
  // stopped already went ahead as if nothing had been pressed.
  const gone = new AbortController();
  gone.abort();
  assert.deepEqual(await runDiscovery('gone-owner', { signal: gone.signal }), { searches: 0, failed: 0, stopped: true });
  assert.equal(isDiscovering('gone-owner'), false);

  let read = 0;
  const summary = writeReviewSummary({
    appId: '1',
    appName: 'Pebble Notes',
    own: true,
    scope: { place: 'all', days: 0, stars: 'all' },
    reviews: async () => {
      read += 1;
      return [];
    },
    writer: null,
    store: 'appstore',
    signal: gone.signal,
  });
  assert.equal(await within(summary, 1_000), 'AbortError');
  assert.equal(read, 0, 'the reviews were read after Stop');

  // A Stop while the reviews are read: the AI is not asked. No AI is set up
  // here, so asking would end in an Error rather than the Stop.
  const during = new AbortController();
  const late = writeReviewSummary({
    appId: '2',
    appName: 'Pebble Notes',
    own: true,
    scope: { place: 'all', days: 0, stars: 'all' },
    reviews: async () => {
      during.abort();
      return [1, 2, 3].map((n) => ({ id: `r${n}`, rating: 4, title: 'Good', body: 'Works well', place: 'us', date: `2026-12-0${n}` }));
    },
    writer: null,
    store: 'appstore',
    signal: during.signal,
  });
  assert.equal(await within(late, 1_000), 'AbortError', 'the AI was asked after a Stop during the read');
});

test('Stop ends a Google Play chart request, which goes through the desktop app', async () => {
  const asked: string[] = [];
  // As the plugin does: the send waits for Google, and a cancel ends it.
  let cancelSend = () => {};
  const root = globalThis as unknown as { window?: unknown };
  root.window = {
    __TAURI_INTERNALS__: {
      invoke: (name: string) => {
        asked.push(name);
        if (name === 'plugin:http|fetch') return Promise.resolve(7);
        if (name === 'plugin:http|fetch_send') return new Promise((_, reject) => (cancelSend = () => reject(new Error('Request canceled'))));
        if (name === 'plugin:http|fetch_cancel') cancelSend();
        return Promise.resolve(null);
      },
    },
  };
  const realNow = Date.now;
  Date.now = () => realNow() + 3_600_000;
  try {
    const stop = new AbortController();
    const charting = fetchChart({ store: 'playstore', country: 'US', category: 'all', kind: 'free' }, { signal: stop.signal });
    await new Promise((resolve) => setTimeout(resolve, 20));
    assert.deepEqual(asked, ['plugin:http|fetch', 'plugin:http|fetch_send']);
    stop.abort();
    assert.equal(await within(charting, 500), 'AbortError');
    assert.ok(asked.includes('plugin:http|fetch_cancel'), 'the request in flight is cancelled');
  } finally {
    Date.now = realNow;
    delete root.window;
  }
});

test('Stop ends the wait for an App Store page and for the text of a picture or a caption, which the desktop app reads with no way to cancel', async () => {
  const asked: string[] = [];
  const answers: Array<(value: unknown) => void> = [];
  const root = globalThis as unknown as { window?: unknown };
  root.window = {
    __TAURI_INTERNALS__: {
      invoke: (name: string) => {
        asked.push(name);
        return new Promise((resolve) => answers.push(resolve));
      },
    },
  };
  const realNow = Date.now;
  Date.now = () => realNow() + 3_600_000;
  try {
    const page = new AbortController();
    const reading = fetchAppStorePage('993090598', 'US', { signal: page.signal });
    await new Promise((resolve) => setTimeout(resolve, 20));
    assert.deepEqual(asked, ['abs_app_store_page']);
    page.abort();
    assert.equal(await within(reading, 500), 'AbortError');

    const text = new AbortController();
    const recognizing = recognizeText(new Uint8ClampedArray(4), 1, 1, ['en'], text.signal);
    await new Promise((resolve) => setTimeout(resolve, 20));
    assert.deepEqual(asked, ['abs_app_store_page', 'abs_ocr_text']);
    text.abort();
    assert.equal(await within(recognizing, 500), 'AbortError');

    // A caption: the picture comes, and Stop comes while its text is read.
    const drawn = globalThis as unknown as { document?: unknown; createImageBitmap?: unknown };
    drawn.createImageBitmap = async () => ({ width: 1, height: 1, close: () => undefined });
    drawn.document = {
      createElement: () => ({ getContext: () => ({ drawImage: () => undefined, getImageData: () => ({ data: new Uint8ClampedArray(4) }) }) }),
    };
    (root.window as { fetch?: unknown }).fetch = async () => new Response(new Uint8Array([1, 2, 3]), { status: 200 });
    try {
      const caption = new AbortController();
      const captioning = readCaption('https://is1-ssl.mzstatic.com/image/thumb/a/b/c/392x696bb.png', 'US', caption.signal);
      await new Promise((resolve) => setTimeout(resolve, 20));
      assert.deepEqual(asked, ['abs_app_store_page', 'abs_ocr_text', 'abs_ocr_text']);
      caption.abort();
      assert.equal(await within(captioning, 500), 'AbortError');
    } finally {
      delete drawn.createImageBitmap;
      delete drawn.document;
    }

    // The answers that come after are dropped, with nothing left to fail.
    for (const answer of answers) answer({ status: 200, body: '' });
    await new Promise((resolve) => setTimeout(resolve, 20));
  } finally {
    Date.now = realNow;
    delete root.window;
  }
});

// --- a Stop holds (the eleventh audit) -------------------------------------------------

test('a list the user stopped is not checked on its own for an hour, and the hold starts at the Stop (eleventh audit)', async () => {
  resetUserStops();
  const now = Date.now();
  const rivals: RivalList = { owner: 'held-owner', rivals: [{ id: '1', name: 'Ludo King', developer: 'Gametion', iconUrl: null, addedAt: 1 }], countries: ['US'] };
  const keywords: KeywordList = { owner: 'held-owner', keywords: [{ term: 'ludo', addedAt: 1 }], countries: ['US'] };
  assert.equal(isRivalListDue(rivals, now), true);
  assert.equal(isKeywordListWaiting(keywords, now), true);
  try {
    stopRivalCheck('held-owner');
    stopKeywordCheck('held-owner');
    // Before, saving what a stopped check had read reloaded the list on
    // screen, which still looked due, and Competitors checked it again at once.
    assert.equal(isRivalListDue(rivals, now), false);
    assert.equal(isKeywordListWaiting(keywords, now), false);
    // What a screen starts when it shows waits too, without reading anything.
    assert.equal((await checkRivalsIfDue('held-owner')).skipped, true);
    assert.equal((await checkKeywordsIfWaiting('held-owner')).skipped, true);
    // Another list is due as before, and this one is an hour on.
    assert.equal(isRivalListDue({ ...rivals, owner: 'other-owner' }, now), true);
    assert.equal(isKeywordListWaiting({ ...keywords, owner: 'other-owner' }, now), true);
    assert.equal(isRivalListDue(rivals, now + 3_700_000), true);
    assert.equal(isKeywordListWaiting(keywords, now + 3_700_000), true);
  } finally {
    resetUserStops();
  }
});

test("Growth's Stop reaches a sync it joined, which the background monitor started (eleventh audit)", async () => {
  const seen: AbortSignal[] = [];
  // The monitor's own signal fires only when its window goes.
  const monitor = new AbortController();
  const started = exclusiveSync('joined-app', monitor.signal, (signal) => {
    seen.push(signal);
    return new Promise((resolve) => signal.addEventListener('abort', () => resolve({ ...IDLE_STATUS }), { once: true }));
  });
  // Growth asks for the same app and gets the sync under way, not a second one.
  const view = new AbortController();
  const joined = exclusiveSync('joined-app', view.signal, async () => {
    throw new Error('A second sync started beside the first');
  });
  assert.equal(joined, started);
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(seen.length, 1, 'the sync never started');
  // The view going away ends only its own wait: the monitor's sync goes on.
  view.abort();
  assert.equal(await within(joined, 100), 'still waiting');
  // Before, Growth's Stop ended that wait only, and the sync ran to its end.
  stopAppSync('joined-app');
  assert.equal(seen[0].aborted, true);
  assert.equal(await within(joined, 1_000), 'done');
  assert.equal(isSyncing('joined-app'), false);

  // The starter's own signal still stops it, as when the monitor's window goes.
  const gone = new AbortController();
  const work = exclusiveSync('joined-app', gone.signal, (signal) => {
    seen.push(signal);
    return new Promise((resolve) => signal.addEventListener('abort', () => resolve({ ...IDLE_STATUS }), { once: true }));
  });
  await new Promise((resolve) => setTimeout(resolve, 20));
  gone.abort();
  assert.equal(await within(work, 1_000), 'done');
  assert.equal(seen[1].aborted, true);
});

// --- a Stop in another window holds a run that starts on its own (the twelfth audit) ---

/**
 * Holds every lock request whose name starts with `prefix` until release(),
 * as a window that asked just before the user pressed Stop in another one.
 * Each request is made for real once released.
 */
function holdLockRequests(prefix: string) {
  const locks = navigator.locks as unknown as { request: (...args: unknown[]) => Promise<unknown> };
  const real = locks.request;
  const waiting: Array<() => void> = [];
  locks.request = (...args: unknown[]) => {
    const go = () => real.apply(navigator.locks, args);
    if (!String(args[0]).startsWith(prefix)) return go();
    return new Promise((resolve, reject) => waiting.push(() => void go().then(resolve, reject)));
  };
  return {
    asked: () => waiting.length,
    release: () => waiting.splice(0).forEach((go) => go()),
    restore: () => void delete (locks as { request?: unknown }).request,
  };
}

async function until(check: () => boolean, what: string): Promise<void> {
  const limit = Date.now() + 3000;
  while (!check()) {
    if (Date.now() > limit) throw new Error(`Timed out waiting for ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 2));
  }
}

test('a run that starts on its own looks for a Stop again once it holds its lock, so a Stop made in another window while it asked holds it (twelfth audit)', async () => {
  resetUserStops();
  const held = holdLockRequests('osg-growth-');
  try {
    // A refresh the monitor starts, while the user stops a refresh of the
    // same app in another window. Before, the refresh ran: the monitor looked
    // for a Stop before it asked for the lock only, and a Stop of a refresh
    // was kept in its own window anyway.
    let ran = 0;
    const task = async () => {
      ran += 1;
      return { ...IDLE_STATUS };
    };
    const refresh = exclusiveSync('held-app-12', undefined, task, true);
    await until(() => held.asked() === 1, 'the refresh to ask for its lock');
    noteUserStop('sync', 'held-app-12');
    held.release();
    await refresh;
    assert.equal(ran, 0, 'the refresh ran after the Stop');
    // Refresh pressed by the user runs, whatever was stopped before.
    const pressed = exclusiveSync('held-app-12', undefined, task);
    await until(() => held.asked() === 1, 'the pressed refresh to ask for its lock');
    held.release();
    await pressed;
    assert.equal(ran, 1, 'Refresh did not run');

    // A competitors check, a keywords check and keyword discovery, the same
    // way. Each would read its list next, which a unit test has no database
    // for, so a check that went ahead fails there.
    const wentAhead = (error: unknown) => ({ skipped: false, error });
    const rivals = checkRivals('held-owner-12', { onItsOwn: true });
    await until(() => held.asked() === 1, 'the competitors check to ask for its lock');
    noteUserStop('rivals', 'held-owner-12');
    held.release();
    assert.equal((await rivals.catch(wentAhead)).skipped, true, 'the competitors check ran after the Stop');

    const keywords = checkKeywords('held-owner-12', { onItsOwn: true });
    await until(() => held.asked() === 1, 'the keywords check to ask for its lock');
    noteUserStop('keywords', 'held-owner-12');
    held.release();
    assert.equal((await keywords.catch(wentAhead)).skipped, true, 'the keywords check ran after the Stop');

    const discovery = runDiscovery('held-owner-12', { onlyDue: true });
    await until(() => held.asked() === 1, 'discovery to ask for its lock');
    noteUserStop('discovery', 'held-owner-12');
    held.release();
    assert.equal((await discovery).skipped, true, 'discovery ran after the Stop');
  } finally {
    held.restore();
    resetUserStops();
  }
});
