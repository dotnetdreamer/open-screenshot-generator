// The auto save chip after a save made by hand (src/lib/cloud/autoSave.ts
// noteSaved). It shows what that save left, the way it does after one of its
// own: a file the cloud turned down for size pauses it with the reason, a file
// that did not upload leaves it waiting to send the rest, and an edit made
// while the save ran is still unsaved. Only a save that carried everything
// reads as Saved, and only for the project and account the chip is about: a
// save keeps the account it began with, so one that ends after a switch went
// to the account before. The same goes for a push of auto save's own that
// fails after a switch: the failure belongs to the account before.
import { afterEach, test } from 'node:test';
import assert from 'node:assert/strict';

const { CloudAutoSaver } = await import('@/lib/cloud/autoSave');

const savers: InstanceType<typeof CloudAutoSaver>[] = [];

/** A saver for an open project, signed in, with auto save on. */
function armed() {
  const saver = new CloudAutoSaver({ flushLocal: () => undefined });
  saver.configure({ projectId: 'p-1', accountId: 'u1', available: true, signedIn: true, enabled: true, openToken: 1 });
  savers.push(saver);
  return saver;
}

/** Where the saves below went: the project and account `armed` sets up. */
const here = { accountId: 'u1', projectId: 'p-1' };
const clean = { ...here, failedAssets: [], refusedAssets: [], refusedReason: '' };
const later = () => new Promise((resolve) => setTimeout(resolve, 5));

afterEach(() => {
  // Its timers would otherwise keep the test run alive.
  for (const saver of savers.splice(0)) saver.detach();
});

test('a save by hand that carried everything reads as saved', () => {
  const saver = armed();
  saver.noteSaved(clean, Date.now());
  const status = saver.getStatus();
  assert.equal(status.state, 'saved');
  assert.equal(status.pendingAssets, 0);
  assert.equal(status.message, null);
  assert.ok(status.savedAt);
});

test('a file the cloud turned down for size pauses auto save with the reason', () => {
  const saver = armed();
  saver.noteSaved(
    { ...here, failedAssets: ['a1'], refusedAssets: ['a1'], refusedReason: 'Your cloud storage is full. Delete a project to free some space' },
    Date.now()
  );
  const status = saver.getStatus();
  assert.equal(status.state, 'paused');
  assert.equal(status.message, 'A file did not fit. Your cloud storage is full. Delete a project to free some space');
  assert.equal(status.pendingAssets, 1);
});

test('two files turned down are counted', () => {
  const saver = armed();
  saver.noteSaved(
    { ...here, failedAssets: ['a1', 'a2'], refusedAssets: ['a1', 'a2'], refusedReason: 'This project has reached the size limit for cloud storage' },
    Date.now()
  );
  assert.equal(saver.getStatus().message, '2 files did not fit. This project has reached the size limit for cloud storage');
});

test('a file that did not upload leaves the rest still to send', () => {
  const saver = armed();
  saver.noteSaved({ ...here, failedAssets: ['a1'], refusedAssets: [], refusedReason: '' }, Date.now());
  const status = saver.getStatus();
  assert.equal(status.state, 'pending');
  assert.equal(status.pendingAssets, 1);
});

test('an edit made while the save ran is still unsaved', async () => {
  const saver = armed();
  const startedAt = Date.now();
  await later();
  saver.noteChange('p-1');
  saver.noteSaved(clean, startedAt);
  assert.equal(saver.getStatus().state, 'pending');
});

test('an edit made before the save began is in it', async () => {
  const saver = armed();
  saver.noteChange('p-1');
  await later();
  saver.noteSaved(clean, Date.now());
  assert.equal(saver.getStatus().state, 'saved');
});

test('a clean save by hand ends a pause an earlier one left', () => {
  const saver = armed();
  saver.noteSaved({ ...here, failedAssets: ['a1'], refusedAssets: ['a1'], refusedReason: 'Your cloud storage is full' }, Date.now());
  assert.equal(saver.getStatus().state, 'paused');
  saver.noteSaved(clean, Date.now());
  const status = saver.getStatus();
  assert.equal(status.state, 'saved');
  assert.equal(status.message, null);
  assert.equal(status.pendingAssets, 0);
  // And it is running again: the next edit is waiting to go up.
  saver.noteChange('p-1');
  assert.equal(saver.getStatus().state, 'pending');
});

test('a save that went to the account before a switch leaves the chip alone', async () => {
  const saver = armed();
  saver.noteChange('p-1');
  assert.equal(saver.getStatus().state, 'pending');
  // Signed in as u1 when it began, as u2 by the time it ended.
  saver.configure({ projectId: 'p-1', accountId: 'u2', available: true, signedIn: true, enabled: true, openToken: 1 });
  await later();
  const before = saver.getStatus();
  saver.noteSaved(clean, Date.now());
  const after = saver.getStatus();
  assert.notEqual(after.state, 'saved');
  assert.equal(after.state, before.state);
  assert.equal(after.savedAt, before.savedAt);
  // A save that did go to u2 still counts.
  saver.noteSaved({ ...clean, accountId: 'u2' }, Date.now());
  assert.equal(saver.getStatus().state, 'saved');
});

test('a save of another project leaves the chip alone', () => {
  const saver = armed();
  saver.noteChange('p-1');
  saver.noteSaved({ ...clean, projectId: 'p-0' }, Date.now());
  assert.equal(saver.getStatus().state, 'pending');
  saver.noteSaved({ ...clean, projectId: 'p-0', failedAssets: ['a1'], refusedAssets: ['a1'], refusedReason: 'Your cloud storage is full' }, Date.now());
  assert.equal(saver.getStatus().state, 'pending');
  assert.equal(saver.getStatus().message, null);
});

test('a push that fails after a switch of account leaves the new account alone', async () => {
  // Nobody is signed in to the cloud here, so every push fails that way. With
  // no switch, the failure is what the chip shows.
  const alone = armed();
  alone.saveNow();
  await later();
  assert.equal(alone.getStatus().state, 'signed-out');
  assert.equal(alone.getStatus().message, 'Sign in again to keep saving this project to the cloud');

  const saver = armed();
  saver.saveNow();
  assert.equal(saver.getStatus().state, 'saving');
  // Signed in as u1 when the push began, as u2 by the time it failed.
  saver.configure({ projectId: 'p-1', accountId: 'u2', available: true, signedIn: true, enabled: true, openToken: 1 });
  await later();
  assert.equal(saver.getStatus().state, 'waiting');
  assert.equal(saver.getStatus().message, null);
});
