// After an error React could not draw past, src/app/error.tsx loads the page
// again at a clean address with a note for the editor. Restarts that keep
// failing stop, so an error that comes back on every start cannot loop. In a
// file of its own: one restart is all a page gets, so the order below matters.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { replaced, sessionStore, setAddress, setStorageAvailable } from './helpers/recoveryWindow';
import { MAX_RESTARTS, RESTART_WINDOW_MS, restartAfterError, startAgain } from '@/lib/editorRecovery';
import { writeSession } from '@/lib/tabs/session';

const RESTARTS = 'open-screenshot-generator.recovery-restarts';
const NOTE = 'open-screenshot-generator.recovery';
const now = 5_000_000;

test('restarts that keep failing stop at the limit', () => {
  setAddress('/?projectId=p1');
  const recent = Array.from({ length: MAX_RESTARTS }, (_, i) => now - 1_000 * (i + 1));
  sessionStore.setItem(RESTARTS, JSON.stringify(recent));
  assert.equal(restartAfterError(now), 'stuck');
  assert.deepEqual(replaced, []);
  assert.equal(sessionStore.getItem(NOTE), null);
});

test('without sessionStorage the restarts cannot be counted, so there are none', () => {
  sessionStore.clear();
  setStorageAvailable(false);
  assert.equal(restartAfterError(now), 'stuck');
  assert.deepEqual(replaced, []);
  setStorageAvailable(true);
});

test('a restart leaves a note naming the project, counts itself and loads a clean address', () => {
  sessionStore.clear();
  writeSession({ tabs: [{ projectId: 'p1', name: 'Ludo Wala', lastActiveAt: 1 }], activeProjectId: 'p1', closed: [] }, { shareAsLast: false });
  setAddress('/?projectId=p1&post=x');
  // Restarts from before the window are forgotten.
  sessionStore.setItem(RESTARTS, JSON.stringify([now - RESTART_WINDOW_MS - 1, now - RESTART_WINDOW_MS - 5]));
  assert.equal(restartAfterError(now), 'restarting');
  assert.deepEqual(replaced, ['/']);
  assert.deepEqual(JSON.parse(sessionStore.getItem(NOTE)!), { projectId: 'p1', name: 'Ludo Wala', at: now });
  assert.deepEqual(JSON.parse(sessionStore.getItem(RESTARTS)!), [now]);

  // React can hand the same error over twice: one restart, counted once.
  assert.equal(restartAfterError(now + 1), 'restarting');
  assert.deepEqual(replaced, ['/']);
  assert.deepEqual(JSON.parse(sessionStore.getItem(RESTARTS)!), [now]);
});

test('Try again forgets the count and loads a clean address', () => {
  setAddress('/?projectId=p1&tabwindow=abcd1234');
  sessionStore.setItem(`${RESTARTS}:abcd1234`, JSON.stringify([now]));
  startAgain();
  assert.equal(sessionStore.getItem(`${RESTARTS}:abcd1234`), null);
  assert.equal(replaced.at(-1), '/?tabwindow=abcd1234');
});
