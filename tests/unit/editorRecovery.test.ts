// A page that dies while a project opens, or twice in a row with it open, must
// not open that project again on the next start: an iPhone went round three
// reloads on one project before iOS closed the app. A reload the user asked
// for is not a death. Each test uses a window key of its own, because the
// start-up answer is kept for the page and node runs this file as one page.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  address,
  lastHistoryState,
  leavePage,
  returnFromCache,
  sessionStore,
  setAddress,
  setVisibility,
} from './helpers/recoveryWindow';
import {
  markOpened,
  markOpening,
  projectAtError,
  recoveryMessage,
  restartUrl,
  takeStartupRecovery,
} from '@/lib/editorRecovery';
import { readWindowSession, writeSession } from '@/lib/tabs/session';

const tab = (projectId: string, name: string) => ({ projectId, name, lastActiveAt: 1 });
const get = (key: string, windowKey: string) => {
  const raw = sessionStore.getItem(`open-screenshot-generator.${key}:${windowKey}`);
  return raw === null ? null : JSON.parse(raw);
};
const set = (key: string, windowKey: string, value: unknown) =>
  sessionStore.setItem(`open-screenshot-generator.${key}:${windowKey}`, JSON.stringify(value));
/** The page before this one was killed while it was on screen (or not). */
const diedBefore = (windowKey: string, hidden = false) => set('page-alive', windowKey, { hidden });

test('a project that was opening when the page died is not opened again', () => {
  writeSession(
    { tabs: [tab('ludo', 'Ludo Wala'), tab('verbivy', 'Verbivy')], activeProjectId: 'ludo', closed: [] },
    { shareAsLast: false, windowKey: 'died' }
  );
  setAddress('/?projectId=ludo&post=abc&tabwindow=died#key');
  markOpening('ludo', 'Ludo Wala', 'died');

  // No pagehide: the web content process was killed and the shell reloaded.
  const recovery = takeStartupRecovery('died');
  assert.deepEqual(recovery, { reason: 'stopped', projectId: 'ludo', name: 'Ludo Wala' });
  assert.equal(address(), '/?tabwindow=died', 'the project and the post are out of the address, the window key stays');
  assert.deepEqual(lastHistoryState, { __NA: true, __PRIVATE_NEXTJS_INTERNALS_TREE: ['tree'] }, "the router's history state is kept");
  const session = readWindowSession('died');
  assert.deepEqual(session?.tabs.map((entry) => entry.projectId), ['verbivy'], 'its tab is off the strip, the others stay');
  assert.equal(session?.activeProjectId, null);
  assert.equal(get('opening', 'died'), null, 'the mark is used up');
  assert.equal(takeStartupRecovery('died'), recovery, 'asked twice in one page, the same answer');
  assert.equal(address(), '/?tabwindow=died');
});

test('start-up marks the page alive, on screen or not, until pagehide', () => {
  setAddress('/');
  assert.equal(takeStartupRecovery('alive'), null);
  assert.deepEqual(get('page-alive', 'alive'), { hidden: false });
  setVisibility('hidden');
  assert.deepEqual(get('page-alive', 'alive'), { hidden: true });
  setVisibility('visible');
  assert.deepEqual(get('page-alive', 'alive'), { hidden: false });
  leavePage();
  assert.equal(get('page-alive', 'alive'), null);
  // Some browsers fire visibilitychange after pagehide. A page that has gone stays gone.
  setVisibility('hidden');
  setVisibility('visible');
  assert.equal(get('page-alive', 'alive'), null);
  returnFromCache();
  assert.deepEqual(get('page-alive', 'alive'), { hidden: false }, 'back from the back-forward cache, alive again');
});

test('a reload the user asked for clears the mark, so the project opens as usual', () => {
  setAddress('/?projectId=calm');
  markOpening('calm', 'Calm', 'reload');
  assert.notEqual(get('opening', 'reload'), null);
  leavePage();
  assert.equal(get('opening', 'reload'), null);
  assert.equal(takeStartupRecovery('reload'), null);
  assert.equal(address(), '/?projectId=calm', 'nothing to recover, so the address is left alone');
  returnFromCache();
  markOpened('calm', 'reload');
});

test('back from the back-forward cache with an open still going, the mark is put back', () => {
  markOpening('cached', 'Cached', 'bfcache');
  leavePage();
  assert.equal(get('opening', 'bfcache'), null);
  returnFromCache();
  assert.deepEqual(get('opening', 'bfcache'), { projectId: 'cached', name: 'Cached' });
  markOpened('cached', 'bfcache');
});

test('an open that settled leaves no mark, and only its own mark is cleared', () => {
  markOpening('first', 'First', 'settled');
  markOpening('second', 'Second', 'settled');
  markOpened('first', 'settled');
  assert.deepEqual(get('opening', 'settled'), { projectId: 'second', name: 'Second' }, 'a later open keeps its mark');
  markOpened('second', 'settled');
  assert.equal(get('opening', 'settled'), null);
  assert.equal(takeStartupRecovery('settled'), null);
});

test('a mark with no name keeps the name an earlier mark of the project gave, or takes its tab name', () => {
  markOpening('kept', 'Kept name', 'names');
  // putProjectOnCanvas marks again without a name.
  markOpening('kept', undefined, 'names');
  assert.deepEqual(get('opening', 'names'), { projectId: 'kept', name: 'Kept name' });
  markOpened('kept', 'names');

  writeSession({ tabs: [tab('tabbed', 'From the tab')], activeProjectId: 'tabbed', closed: [] }, { shareAsLast: false, windowKey: 'tabname' });
  markOpening('tabbed', null, 'tabname');
  assert.deepEqual(takeStartupRecovery('tabname'), { reason: 'stopped', projectId: 'tabbed', name: 'From the tab' });
  // That mark was the page before's. This page has nothing opening.
  markOpened('tabbed', 'tabname');
});

test('the first death on screen with a project open counts, and the project opens again', () => {
  setAddress('/?projectId=big');
  diedBefore('once');
  assert.equal(takeStartupRecovery('once'), null);
  assert.deepEqual(get('page-deaths', 'once'), { projectId: 'big', count: 1 });
  assert.equal(address(), '/?projectId=big');
});

test('the second death in a row with the same project open does not open it again', () => {
  writeSession({ tabs: [tab('big', 'Big Deck')], activeProjectId: 'big', closed: [] }, { shareAsLast: false, windowKey: 'twice' });
  setAddress('/?projectId=big');
  diedBefore('twice');
  set('page-deaths', 'twice', { projectId: 'big', count: 1 });
  assert.deepEqual(takeStartupRecovery('twice'), { reason: 'stopped-again', projectId: 'big', name: 'Big Deck' });
  assert.equal(address(), '/');
  assert.equal(get('page-deaths', 'twice'), null, 'the count starts over');
});

test('killed out of sight while its project opened, the project opens again once, not twice', () => {
  writeSession({ tabs: [tab('heavy', 'Heavy Deck')], activeProjectId: 'heavy', closed: [] }, { shareAsLast: false, windowKey: 'away' });
  setAddress('/?projectId=heavy');
  // The user went to another app while the project opened, and iOS ended the
  // page there. The timer that clears the mark does not run in a suspended app.
  diedBefore('away', true);
  set('opening', 'away', { projectId: 'heavy', name: 'Heavy Deck' });
  assert.equal(takeStartupRecovery('away'), null);
  assert.deepEqual(get('page-deaths', 'away'), { projectId: 'heavy', count: 1 });
  assert.equal(get('opening', 'away'), null, 'the mark is used up');
  assert.equal(address(), '/?projectId=heavy', 'the project opens again');
  assert.deepEqual(readWindowSession('away')?.tabs.map((entry) => entry.projectId), ['heavy'], 'its tab stays');

  writeSession({ tabs: [tab('heavy', 'Heavy Deck')], activeProjectId: 'heavy', closed: [] }, { shareAsLast: false, windowKey: 'away2' });
  diedBefore('away2', true);
  set('opening', 'away2', { projectId: 'heavy', name: 'Heavy Deck' });
  set('page-deaths', 'away2', { projectId: 'heavy', count: 1 });
  assert.deepEqual(takeStartupRecovery('away2'), { reason: 'stopped', projectId: 'heavy', name: 'Heavy Deck' });
  assert.equal(address(), '/');
  assert.equal(get('page-deaths', 'away2'), null, 'the count starts over');
});

test('a death out of sight while one project opened counts against that project, not the address', () => {
  setAddress('/?projectId=old');
  diedBefore('elsewhere', true);
  set('opening', 'elsewhere', { projectId: 'new', name: 'New' });
  set('page-deaths', 'elsewhere', { projectId: 'old', count: 1 });
  assert.equal(takeStartupRecovery('elsewhere'), null);
  assert.deepEqual(get('page-deaths', 'elsewhere'), { projectId: 'new', count: 1 });
});

test('deaths in the background, other projects and a normal end do not add up', () => {
  setAddress('/?projectId=big');
  // iOS ended the page while another app was in front.
  diedBefore('background', true);
  set('page-deaths', 'background', { projectId: 'big', count: 1 });
  assert.equal(takeStartupRecovery('background'), null);
  assert.deepEqual(get('page-deaths', 'background'), { projectId: 'big', count: 1 }, 'not counted, not forgotten');

  diedBefore('other');
  set('page-deaths', 'other', { projectId: 'small', count: 1 });
  assert.equal(takeStartupRecovery('other'), null);
  assert.deepEqual(get('page-deaths', 'other'), { projectId: 'big', count: 1 });

  // The page before left with a pagehide, so nothing was killed.
  set('page-deaths', 'normal', { projectId: 'big', count: 1 });
  assert.equal(takeStartupRecovery('normal'), null);
  assert.equal(get('page-deaths', 'normal'), null);

  setAddress('/');
  diedBefore('noproject');
  set('page-deaths', 'noproject', { projectId: 'big', count: 1 });
  assert.equal(takeStartupRecovery('noproject'), null);
  assert.equal(get('page-deaths', 'noproject'), null, 'no project open, nothing to count');
});

test('a note from the error page wins over a mark, and an old note is ignored', () => {
  const now = 1_000_000;
  set('recovery', 'noted', { projectId: 'broke', name: 'Broke', at: now - 2_000 });
  set('opening', 'noted', { projectId: 'other', name: 'Other' });
  assert.deepEqual(takeStartupRecovery('noted', now), { reason: 'error', projectId: 'broke', name: 'Broke' });
  assert.equal(get('recovery', 'noted'), null);
  assert.equal(get('opening', 'noted'), null);

  set('recovery', 'stale', { projectId: 'old', name: 'Old', at: now - 61_000 });
  assert.equal(takeStartupRecovery('stale', now), null);
});

test('a mark that is not ours or not whole is ignored', () => {
  sessionStore.setItem('open-screenshot-generator.opening:junk', '{"projectId":42}');
  assert.equal(takeStartupRecovery('junk'), null);
  sessionStore.setItem('open-screenshot-generator.opening:broken', '{not json');
  assert.equal(takeStartupRecovery('broken'), null);
});

test('a note after an error names the project on its way in, else the one in the address', () => {
  writeSession({ tabs: [tab('shown', 'Shown')], activeProjectId: 'shown', closed: [] }, { shareAsLast: false, windowKey: 'blame' });
  assert.deepEqual(projectAtError('https://app.test/?projectId=shown', 'blame'), { projectId: 'shown', name: 'Shown' });
  markOpening('incoming', 'Incoming', 'blame');
  assert.deepEqual(projectAtError('https://app.test/?projectId=shown', 'blame'), { projectId: 'incoming', name: 'Incoming' });
  markOpened('incoming', 'blame');
  assert.deepEqual(projectAtError('https://app.test/', 'blame'), { projectId: null, name: null });
});

test('a restart keeps what says which window this is and drops what opens something', () => {
  assert.equal(
    restartUrl('https://app.test/osg/?projectId=p&shared=abc&template=kassa&post=x&collab=room#key'),
    '/osg/'
  );
  assert.equal(restartUrl('https://app.test/?panel=dock&host=w_1&projectId=p'), '/?panel=dock&host=w_1');
  assert.equal(restartUrl('https://app.test/?tabwindow=abcd1234&projectId=p'), '/?tabwindow=abcd1234');
});

test('what the editor says names the project and where it is, in straight quotes', () => {
  assert.deepEqual(recoveryMessage({ reason: 'stopped', projectId: 'p', name: 'Ludo Wala' }, true), {
    title: 'The editor stopped while opening "Ludo Wala"',
    description: 'A blank project is open instead. "Ludo Wala" is still in Recent projects, but it may need more memory than this device has.',
  });
  assert.deepEqual(recoveryMessage({ reason: 'stopped', projectId: null, name: null }, true), {
    title: 'The editor stopped while opening a project',
    description: 'A blank project is open instead. The project is still in Recent projects, but it may need more memory than this device has.',
  });
  assert.deepEqual(recoveryMessage({ reason: 'stopped-again', projectId: 'p', name: 'Big Deck' }, true), {
    title: 'The editor stopped twice with "Big Deck" open',
    description: 'A blank project is open instead. "Big Deck" is still in Recent projects, but it may need more memory than this device has.',
  });
  assert.deepEqual(recoveryMessage({ reason: 'stopped-again', projectId: 'p', name: null }, false), {
    title: 'The editor stopped twice with a project open',
    description: 'The project is still in Recent projects, but it may need more memory than this device has.',
  });
  assert.deepEqual(recoveryMessage({ reason: 'error', projectId: 'p', name: 'Verbivy' }, true), {
    title: 'The editor hit an error and started over',
    description: 'A blank project is open instead. "Verbivy" is still in Recent projects.',
  });
  assert.deepEqual(recoveryMessage({ reason: 'error', projectId: null, name: null }, false), {
    title: 'The editor hit an error and started over',
    description: 'Your projects are still in Recent projects.',
  });
});
