// The Growth browser gives way to Stop. Its wait for a page to settle ends
// while it looks at the page (the thirteenth audit's sweep): a look can take
// ten seconds on a busy page, and the desktop app can't call one off, so only
// the pauses between looks heard the Stop before. And a page asked for before
// a Stop is not sent after it (the fourteenth audit).

import { answers, callsTo, resetDesktop, wait } from './helpers/translationDesktop';
import assert from 'node:assert/strict';
import test from 'node:test';
import { browserState, closeBrowser, goTo, openPage, settle } from '@/lib/growth/setup/browser';

function within(work: Promise<unknown>, ms: number): Promise<string> {
  return Promise.race([
    work.then(
      () => 'done',
      (error: Error) => error?.name ?? String(error)
    ),
    new Promise<string>((resolve) => setTimeout(() => resolve('still waiting'), ms)),
  ]);
}

async function until(done: () => boolean, what: string): Promise<void> {
  const limit = Date.now() + 3000;
  while (!done()) {
    if (Date.now() > limit) throw new Error(`Timed out waiting for ${what}`);
    await wait(5);
  }
}

function desktop(): void {
  resetDesktop();
  (globalThis as unknown as { __TAURI_INTERNALS__: Record<string, unknown> }).__TAURI_INTERNALS__.transformCallback = () => 1;
  answers.abs_growth_browser_open = () => ({ embedded: true });
  answers.abs_growth_browser_go = () => null;
  answers.abs_growth_browser_close = () => null;
}

// First in the file: the browser's events are set up once, by its first open.
test('Stop while the browser is still being set up for its first page sends no open', async () => {
  desktop();
  // Rust takes its time to set the events up.
  let ready = () => {};
  answers['plugin:event|listen'] = () => new Promise((resolve) => (ready = () => resolve(1)));
  const stop = new AbortController();
  const opening = openPage('https://appstoreconnect.apple.com/', stop.signal);
  try {
    await until(() => callsTo('plugin:event|listen').length === 1, 'the events to be set up');
    stop.abort();
    assert.equal(await within(opening, 300), 'AbortError');
  } finally {
    // Let go after a failure too: the events are set up once for the whole
    // file, and a setup left waiting here would hold every test after this one.
    ready();
    await opening.catch(() => undefined);
  }
  await wait(50);
  // Before, the open went out once the events were set up, and the browser
  // came up after the chat said Stopped.
  assert.equal(callsTo('abs_growth_browser_open').length, 0, 'the browser was opened after Stop');
  assert.equal(browserState().open, false);
});

test('a page asked for after Stop is not sent to the browser', async () => {
  desktop();
  answers['plugin:event|listen'] = () => 1;
  await openPage('https://appstoreconnect.apple.com/');
  const stop = new AbortController();
  stop.abort();
  try {
    assert.equal(await within(goTo('https://play.google.com/console/', stop.signal), 300), 'AbortError');
    assert.equal(callsTo('abs_growth_browser_go').length, 0, 'the page was sent after Stop');
    assert.equal(browserState().url, 'https://appstoreconnect.apple.com/');
  } finally {
    await closeBrowser();
  }
});

test('Stop ends the wait for a page to settle while a look at the page is still out', async () => {
  desktop();
  answers['plugin:event|listen'] = () => 1;
  let looking = false;
  // The page doesn't answer the look, as a busy one can for ten seconds.
  answers.abs_growth_browser_run = () => {
    looking = true;
    return new Promise(() => undefined);
  };
  await openPage('https://appstoreconnect.apple.com/');
  const stop = new AbortController();
  const settled = settle({ signal: stop.signal });
  await until(() => looking, 'the look');
  stop.abort();
  assert.equal(await within(settled, 300), 'AbortError');
  assert.equal(callsTo('abs_growth_browser_run').length, 1, 'the page was looked at again after Stop');
  await closeBrowser();
});
