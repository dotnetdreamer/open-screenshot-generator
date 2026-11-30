// Sync (src/lib/sync) and Social's use of it (src/lib/social/syncRules.ts):
// each computer's document merged with what this computer has, row by row,
// the newest change winning and deletions included; the rules for which rows
// travel, which computer sends a workspace's posts, which workspace a first
// sync lets go, and which files go where.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DAY, deviceOfDocument, documentName, mergeDocuments, readDocument, stillWritten, type DeviceDocument, type SyncedRow } from '@/lib/sync/records';
import { nextSyncStamp, sawSyncStamp } from '@/lib/sync/clock';
import { SyncTimeoutError, within } from '@/lib/sync/deadline';
import { filesToFetch, guardPlan, mergeSocial, planFiles, senderChanges, sendsHere, sharedPart, socialKeyOf, socialRankOf, untouchedWorkspaces, waitingForHandover, withLocalPart, writesDocument, type Handover, type LastWrite, type Sender } from '@/lib/social/syncRules';
import { runStopped } from '@/lib/social/sender';

const NOW = Date.UTC(2030, 2, 18, 12, 0);
const keyOf = (_table: string, row: SyncedRow) => (typeof row.id === 'string' ? row.id : null);

function document(device: string, tables: Record<string, SyncedRow[]>, deleted: DeviceDocument['deleted'] = []): DeviceDocument {
  return { formatVersion: 1, device, deviceName: device, writtenAt: NOW, tables, deleted };
}

test('the newest change to each row wins, whichever computer made it', () => {
  const local = { tables: { posts: [{ id: 'a', caption: 'here, older', syncAt: 1 }, { id: 'b', caption: 'here, newer', syncAt: 5 }] }, deleted: [] };
  const plan = mergeDocuments(local, [document('c2', { posts: [{ id: 'a', caption: 'there, newer', syncAt: 2 }, { id: 'b', caption: 'there, older', syncAt: 4 }, { id: 'c', caption: 'only there', syncAt: 3 }] })], keyOf);
  assert.deepEqual(plan.put.posts?.map((row) => row.caption).sort(), ['only there', 'there, newer']);
  assert.equal(plan.remove.posts, undefined);
});

test('a tie goes the same way on every computer', () => {
  const mine = { id: 'a', caption: 'Mine', syncAt: 7 };
  const theirs = { id: 'a', caption: 'Theirs', syncAt: 7 };
  const here = mergeDocuments({ tables: { posts: [mine] }, deleted: [] }, [document('c2', { posts: [theirs] })], keyOf);
  const there = mergeDocuments({ tables: { posts: [theirs] }, deleted: [] }, [document('c1', { posts: [mine] })], keyOf);
  const winnerHere = here.put.posts?.[0]?.caption ?? mine.caption;
  const winnerThere = there.put.posts?.[0]?.caption ?? theirs.caption;
  assert.equal(winnerHere, winnerThere);
});

test('a deletion takes out a row last changed before it, and a change after a deletion brings the row back', () => {
  const at = (minutes: number) => NOW - DAY + minutes * 60_000;
  const local = { tables: { posts: [{ id: 'gone', syncAt: at(10) }, { id: 'kept', syncAt: at(30) }] }, deleted: [] };
  const plan = mergeDocuments(local, [document('c2', {}, [{ table: 'posts', id: 'gone', at: at(20) }, { table: 'posts', id: 'kept', at: at(20) }])], keyOf);
  assert.deepEqual(plan.remove.posts, ['gone']);
  assert.deepEqual(plan.deleted.map((entry) => entry.id).sort(), ['gone', 'kept']);
  // Deleted here, changed later elsewhere: it comes back.
  const back = mergeDocuments({ tables: { posts: [] }, deleted: [{ table: 'posts', id: 'x', at: at(20) }] }, [document('c2', { posts: [{ id: 'x', syncAt: at(25) }] })], keyOf);
  assert.deepEqual(back.put.posts?.map((row) => row.id), ['x']);
  // Deleted here after the change elsewhere: it stays gone, and isn't written back.
  const stays = mergeDocuments({ tables: { posts: [] }, deleted: [{ table: 'posts', id: 'x', at: at(30) }] }, [document('c2', { posts: [{ id: 'x', syncAt: at(25) }] })], keyOf);
  assert.equal(stays.put.posts, undefined);
});

test('deletions are kept for good, the newest one per row, so an old document left by a computer that stopped never brings a row back', () => {
  const old = { table: 'posts', id: 'a', at: NOW - 900 * DAY };
  const plan = mergeDocuments({ tables: { posts: [] }, deleted: [old, { table: 'posts', id: 'b', at: 5 }] }, [document('c2', {}, [{ table: 'posts', id: 'b', at: NOW - DAY }])], keyOf);
  assert.deepEqual(plan.deleted, [old, { table: 'posts', id: 'b', at: NOW - DAY }]);
  // The computer that stopped two years ago still names the row in its document: it stays deleted.
  const stale = mergeDocuments({ tables: { posts: [] }, deleted: plan.deleted }, [document('dead', { posts: [{ id: 'a', syncAt: NOW - 1000 * DAY }] })], keyOf);
  assert.equal(stale.put.posts, undefined);
});

test("a table this computer doesn't know is left alone, and a row without a key is skipped", () => {
  const plan = mergeDocuments({ tables: { posts: [] }, deleted: [] }, [document('c2', { newer: [{ id: 'z', syncAt: 1 }], posts: [{ caption: 'no id', syncAt: 1 }] })], keyOf);
  assert.deepEqual(plan.put, {});
});

test("a document is read only when it is one, and named for its computer", () => {
  assert.equal(documentName('c1abc'), 'device-c1abc.json');
  assert.equal(deviceOfDocument('device-c1abc.json'), 'c1abc');
  assert.equal(deviceOfDocument('README.md'), null);
  assert.equal(deviceOfDocument('device-../x.json'), null);
  assert.equal(readDocument({ formatVersion: 2, device: 'c', tables: {} }), null);
  assert.equal(readDocument('not json'), null);
  const read = readDocument({ formatVersion: 1, device: 'c', tables: { posts: [{ id: 'a' }, null, 'x'] }, deleted: [{ table: 'posts', id: 'b', at: 1 }, { bad: true }] });
  assert.deepEqual(read?.tables.posts, [{ id: 'a' }]);
  assert.deepEqual(read?.deleted, [{ table: 'posts', id: 'b', at: 1 }]);
  assert.equal(read?.deviceName, 'Another computer');
});

test("Social's rows travel by key; of meta only which Page holds pictures, never this computer's own settings", () => {
  assert.equal(socialKeyOf('posts', { id: 'p1' }), 'p1');
  assert.equal(socialKeyOf('stats', { key: 'acct|remote' }), 'acct|remote');
  assert.equal(socialKeyOf('meta', { key: 'pictureHost:w1', value: 'page' }), 'pictureHost:w1');
  assert.equal(socialKeyOf('meta', { key: 'settings', value: {} }), null);
  assert.equal(socialKeyOf('meta', { key: 'upkeepAt', value: 1 }), null);
});

test('one computer sends a workspace: the one named, or any when none is; a handover is made only by the sender it names', () => {
  assert.equal(sendsHere(undefined, 'c1'), true);
  assert.equal(sendsHere({ device: 'c1' }, 'c1'), true);
  assert.equal(sendsHere({ device: 'c2' }, 'c1'), false);
  const senders = new Map<string, Sender>([
    ['w2', { device: 'c1', name: 'Mac', since: 100 }],
    ['w3', { device: 'c1', name: 'Mac', since: 300 }],
    ['w4', { device: 'c2', name: 'Laptop', since: 100 }],
  ]);
  const handovers = new Map<string, Handover>([
    // Asked of this computer's time as sender: handed over.
    ['w2', { device: 'c2', name: 'Laptop', at: 150, from: 100 }],
    // Asked of an earlier sender: it no longer stands, whatever the clocks say.
    ['w3', { device: 'c2', name: 'Laptop', at: 999, from: 100 }],
    // Another computer's workspace: not this one's to give.
    ['w4', { device: 'c3', name: 'Office', at: 150, from: 100 }],
  ]);
  const plan = senderChanges(['w1', 'w2', 'w3', 'w4'], senders, handovers, 'c1');
  assert.deepEqual(plan.claim, ['w1']);
  assert.deepEqual(plan.handOver.map((entry) => [entry.workspaceId, entry.to.device]), [['w2', 'c2']]);
  // The computer that asked waits only while its request names the sender there is.
  assert.equal(waitingForHandover({ device: 'c1', name: 'Mac', since: 100 }, { device: 'c2', name: 'Laptop', at: 150, from: 100 }, 'c2'), true);
  assert.equal(waitingForHandover({ device: 'c2', name: 'Laptop', since: 400 }, { device: 'c2', name: 'Laptop', at: 150, from: 100 }, 'c2'), false);
  assert.equal(waitingForHandover({ device: 'c1', name: 'Mac', since: 300 }, { device: 'c2', name: 'Laptop', at: 150, from: 100 }, 'c2'), false);
});

test('who sends and who asked travel in meta; this computer\'s own settings never do', () => {
  assert.equal(socialKeyOf('meta', { key: 'sender:w1', value: {} }), 'sender:w1');
  assert.equal(socialKeyOf('meta', { key: 'handover:w1', value: {} }), 'handover:w1');
  assert.equal(socialKeyOf('meta', { key: 'expiryWarned:a1', value: 1 }), null);
});

// Computers in these tests: c1 sends w1's posts, c2 and c3 don't.
const SENDER = (device: string) => ({ device, senderBefore: () => 'c1', senderAfter: () => 'c1', now: NOW });

test('on the computer that sends, a one-off post that went out turns down a change from elsewhere whole, even one waiting for approval', () => {
  const here = { id: 'p1', workspaceId: 'w1', at: 1_000, accountIds: ['a1'], state: 'scheduled', caption: 'Old words', sentThrough: 1_000, repeat: null, syncAt: 5, syncBy: 'c1' };
  // Changed on a computer that hadn't heard it went out: a new time, an account more, new words waiting for an OK.
  const incoming = { ...here, at: 9_000, accountIds: ['a1', 'a2'], caption: 'New words', approval: { status: 'waiting' }, sentThrough: undefined, syncAt: 7, syncBy: 'c2' };
  const posted = { id: 'p1|1000|a1', postId: 'p1', workspaceId: 'w1', status: 'posted', syncBy: 'c1' };
  const plan = guardPlan({ put: { posts: [incoming] }, remove: {}, posts: [here], deliveries: [posted], ...SENDER('c1') });
  // Nothing of it is written here: no half-merged post (scheduled, with words waiting for approval).
  assert.deepEqual(plan.put.posts, []);
  // This computer's post is stamped now, so it wins on the computer that made the change too.
  assert.deepEqual(plan.restamp.posts, ['p1']);
  assert.deepEqual(plan.late, ['p1']);
  // The sender's own change is taken; so is anything on a computer that doesn't send, or when every send failed.
  assert.equal(guardPlan({ put: { posts: [{ ...incoming, syncBy: 'c1' }] }, remove: {}, posts: [here], deliveries: [posted], ...SENDER('c1') }).put.posts![0].at, 9_000);
  assert.equal(guardPlan({ put: { posts: [incoming] }, remove: {}, posts: [here], deliveries: [posted], ...SENDER('c3') }).put.posts![0].at, 9_000);
  const failed = guardPlan({ put: { posts: [incoming] }, remove: {}, posts: [here], deliveries: [{ ...posted, status: 'failed' }], ...SENDER('c1') });
  assert.equal(failed.put.posts![0].at, 9_000);
  assert.deepEqual(failed.late, []);
  // A change in sync's stamps or the calendar block alone isn't worth a notice.
  const quiet = guardPlan({ put: { posts: [{ ...here, length: 60, syncAt: 9, syncBy: 'c2' }] }, remove: {}, posts: [here], deliveries: [posted], ...SENDER('c1') });
  assert.deepEqual([quiet.put.posts, quiet.late], [[], []]);
});

test('how far a series was sent only moves on, whichever computer changed it last', () => {
  const here = { id: 's1', workspaceId: 'w1', repeat: { every: 'day' }, sentThrough: 5_000, syncAt: 5, syncBy: 'c1' };
  const stale = { ...here, caption: 'Edited', sentThrough: 3_000, syncAt: 9, syncBy: 'c2' };
  const plan = guardPlan({ put: { posts: [stale] }, remove: {}, posts: [here], deliveries: [], ...SENDER('c3') });
  assert.equal(plan.put.posts![0].sentThrough, 5_000);
  assert.equal(plan.put.posts![0].caption, 'Edited');
  assert.equal(plan.put.posts![0].syncAt, NOW);
  const ahead = guardPlan({ put: { posts: [{ ...stale, sentThrough: 8_000 }] }, remove: {}, posts: [here], deliveries: [], ...SENDER('c1') });
  assert.equal(ahead.put.posts![0].sentThrough, 8_000);
  assert.equal(ahead.put.posts![0].syncAt, 9);
});

test("a delivery: the sender's record is believed, what went out beats a try from anyone, and an older copy's change is turned down", () => {
  const post = { id: 'p1', workspaceId: 'w1', syncAt: 5 };
  const posted = { id: 'd1', postId: 'p1', workspaceId: 'w1', status: 'posted', syncAt: 5, syncBy: 'c1' };
  const failed = { id: 'd2', postId: 'p1', workspaceId: 'w1', status: 'failed', syncAt: 5, syncBy: 'c1' };
  // A Retry pressed on another computer's older copy.
  const stale = { ...posted, status: 'retrying', syncAt: 9, syncBy: 'c2' };
  const plan = guardPlan({ put: { deliveries: [stale, { ...failed, status: 'retrying', syncAt: 9, syncBy: 'c2' }] }, remove: { deliveries: ['d1'] }, posts: [post], deliveries: [posted, failed], ...SENDER('c1') });
  assert.deepEqual(plan.put.deliveries, []);
  assert.deepEqual(plan.remove.deliveries, []);
  assert.deepEqual(plan.restamp.deliveries, ['d1', 'd2']);
  // What went out beats a try, whoever wrote it.
  const out = guardPlan({ put: { deliveries: [{ ...failed, status: 'posted', syncAt: 9, syncBy: 'c3' }] }, remove: {}, posts: [post], deliveries: [failed], ...SENDER('c1') });
  assert.deepEqual(out.put.deliveries!.map((row) => row.status), ['posted']);
  // A computer that doesn't send takes what the sender wrote, and keeps its copy against anyone else's.
  const sent = { ...posted, followUps: [{ status: 'posted' }], syncAt: 9, syncBy: 'c1' };
  assert.deepEqual(guardPlan({ put: { deliveries: [sent] }, remove: {}, posts: [post], deliveries: [posted], ...SENDER('c3') }).put.deliveries!.length, 1);
  const kept = guardPlan({ put: { deliveries: [stale] }, remove: {}, posts: [post], deliveries: [posted], ...SENDER('c3') });
  assert.deepEqual([kept.put.deliveries, kept.restamp.deliveries], [[], undefined]);
  // The post deleted elsewhere takes its deliveries with it.
  const gone = guardPlan({ put: {}, remove: { posts: ['p1'], deliveries: ['d1'] }, posts: [post], deliveries: [posted], ...SENDER('c1') });
  assert.deepEqual(gone.remove.deliveries, ['d1']);
});

test('a handover: the computer taking over believes the records of the one that sent until now, a stale try of its own included', () => {
  const post = { id: 'p1', workspaceId: 'w1', at: 1_000, repeat: null, syncAt: 5, syncBy: 'c1' };
  // c2 asked to send. Its copy of the record is an old try; c1's handover document says it went out.
  const staleTry = { id: 'd1', postId: 'p1', workspaceId: 'w1', status: 'retrying', pendingAt: NOW, syncAt: 5, syncBy: 'c1' };
  const receipt = { ...staleTry, status: 'posted', pendingAt: undefined, followUps: [{ status: 'posted' }], syncAt: 9, syncBy: 'c1' };
  const handover = { device: 'c2', senderBefore: () => 'c1', senderAfter: () => 'c2', now: NOW };
  const plan = guardPlan({ put: { deliveries: [receipt] }, remove: {}, posts: [post], deliveries: [staleTry], ...handover });
  assert.deepEqual(plan.put.deliveries!.map((row) => [row.status, row.followUps]), [['posted', [{ status: 'posted' }]]]);
  assert.equal(plan.restamp.deliveries, undefined);
  // The same receipt on a record that got as far: c1's follow-up progress too.
  const sameRank = guardPlan({ put: { deliveries: [receipt] }, remove: {}, posts: [post], deliveries: [{ ...receipt, followUps: [{ status: 'waiting' }], syncAt: 6 }], ...handover });
  assert.deepEqual(sameRank.put.deliveries!.map((row) => row.followUps), [[{ status: 'posted' }]]);
  // A change the sender made to a post before it handed over is taken as it is.
  const edited = { ...post, caption: 'Fixed', syncAt: 9, syncBy: 'c1' };
  assert.equal(guardPlan({ put: { posts: [edited] }, remove: {}, posts: [post], deliveries: [receipt], ...handover }).put.posts![0].caption, 'Fixed');
});

test('a file bigger than what one sync fetches still comes, alone; the rest come in the syncs after', () => {
  const MB = 1024 * 1024;
  assert.deepEqual(filesToFetch([{ id: 'big', size: 310 * MB }, { id: 'small', size: MB }], 300 * MB), ['big']);
  assert.deepEqual(filesToFetch([{ id: 'small', size: MB }, { id: 'big', size: 310 * MB }, { id: 'tiny', size: 1 }], 300 * MB), ['small', 'tiny']);
  assert.deepEqual(filesToFetch([], 300 * MB), []);
});

test('a try waits while its post waits for approval', () => {
  const post = { id: 'p1', workspaceId: 'w1', kind: 'post', state: 'scheduled', at: NOW, accountIds: ['a1'], repeat: null, approval: { status: 'waiting' } } as unknown as Parameters<typeof runStopped>[0];
  assert.equal(runStopped(post, NOW, NOW, 'a1'), 'The post was waiting for approval before it went out');
  assert.equal(runStopped({ ...post, approval: undefined }, NOW, NOW, 'a1'), null);
});

test("an account's sign-in state stays on its computer: never written to the document, kept here when the row comes back", () => {
  const account = { id: 'a1', handle: 'pebble', status: 'needs-sign-in', statusReason: 'Turned down', expiresAt: 123, syncAt: 4 };
  const shared = sharedPart('accounts', account);
  assert.deepEqual(Object.keys(shared).sort(), ['handle', 'id', 'syncAt']);
  assert.deepEqual(sharedPart('posts', account), account);
  const back = withLocalPart('accounts', { ...shared, handle: 'pebble2' }, account);
  assert.deepEqual([back.handle, back.status, back.statusReason, back.expiresAt], ['pebble2', 'needs-sign-in', 'Turned down', 123]);
  // An account new here starts signed in nowhere on this computer, with nothing about a sign-in it doesn't have.
  const fresh = withLocalPart('accounts', { ...shared, expiresAt: 999 }, undefined);
  assert.equal(fresh.status, 'ok');
  assert.equal('expiresAt' in fresh, false);
});

test('the untouched workspace a computer starts with is the one with nothing in it', () => {
  const tables = {
    workspaces: [{ id: 'empty', slots: [] }, { id: 'with-post', slots: [] }, { id: 'with-slots', slots: [{ day: 1, minute: 600 }] }, { id: 'with-logo', slots: [], logo: 'data:' }],
    posts: [{ id: 'p', workspaceId: 'with-post' }],
  };
  assert.deepEqual(untouchedWorkspaces(tables), ['empty']);
});

test('files: sent when only here, fetched when only there, taken out when nobody names them, kept when too big or past the count', () => {
  const plan = planFiles({
    media: [
      { id: 'mine', size: 10 },
      { id: 'theirs', size: 10 },
      { id: 'huge', size: 1_000 },
      { id: 'both', size: 10 },
    ],
    here: new Set(['mine', 'huge', 'both']),
    there: new Set(['theirs', 'both', 'orphan', 'still-named']),
    named: new Set(['mine', 'theirs', 'huge', 'both', 'still-named']),
    maxBytes: 100,
    maxCount: 10,
  });
  assert.deepEqual(plan.send, ['mine']);
  assert.deepEqual(plan.fetch, ['theirs']);
  assert.deepEqual(plan.remove, ['orphan']);
  assert.deepEqual(plan.kept, ['huge']);
  const full = planFiles({ media: [{ id: 'a', size: 1 }, { id: 'b', size: 1 }], here: new Set(['a', 'b']), there: new Set(['x']), named: new Set(['a', 'b', 'x']), maxBytes: 100, maxCount: 2 });
  assert.deepEqual(full.send, ['a']);
  assert.deepEqual(full.kept, ['b']);
});

// The fifth outside audit (2026-11-30).

test('a delivery that went out wins a merge over the try before it, even when a clock set back stamped it earlier', () => {
  // The try, stamped by a clock that ran an hour fast; the record that it went out, stamped after the clock was set right.
  const tryFirst = { id: 'd1', postId: 'p1', workspaceId: 'w1', status: 'retrying', syncAt: NOW + 3_600_000, syncBy: 'c1' };
  const wentOut = { ...tryFirst, status: 'posted', syncAt: NOW };
  const here = mergeSocial({ tables: { deliveries: [tryFirst] }, deleted: [] }, [document('c1', { deliveries: [wentOut] })]);
  assert.deepEqual(here.put.deliveries?.map((row) => row.status), ['posted']);
  const there = mergeSocial({ tables: { deliveries: [wentOut] }, deleted: [] }, [document('c2', { deliveries: [tryFirst] })]);
  assert.equal(there.put.deliveries, undefined);
  // With three computers: the record that it went out, from one, against the newer-stamped try from another.
  const third = mergeSocial({ tables: { deliveries: [] }, deleted: [] }, [document('c1', { deliveries: [wentOut] }), document('c2', { deliveries: [tryFirst] })]);
  assert.deepEqual(third.put.deliveries?.map((row) => row.status), ['posted']);
  // Between two that went out, the newer still wins: its follow-ups got further.
  const further = { ...wentOut, followUps: [{ status: 'posted' }], syncAt: NOW + 1 };
  assert.deepEqual(mergeSocial({ tables: { deliveries: [wentOut] }, deleted: [] }, [document('c1', { deliveries: [further] })]).put.deliveries?.map((row) => row.followUps), [[{ status: 'posted' }]]);
  // Every other row: the newest stamp, as before.
  assert.equal(socialRankOf('posts', { status: 'posted' }), 0);
});

test("at a handover, a copy saying a delivery that went out didn't is turned down, even one the computer that sent it wrote", () => {
  const post = { id: 'p1', workspaceId: 'w1', at: 1_000, repeat: null, syncAt: 5, syncBy: 'c1' };
  const wentOut = { id: 'd1', postId: 'p1', workspaceId: 'w1', status: 'posted', syncAt: 5, syncBy: 'c1' };
  const backwards = { ...wentOut, status: 'retrying', pendingAt: NOW, nextTryAt: NOW, syncAt: 9, syncBy: 'c1' };
  const handover = { device: 'c2', senderBefore: () => 'c1', senderAfter: () => 'c2', now: NOW };
  const plan = guardPlan({ put: { deliveries: [backwards] }, remove: {}, posts: [post], deliveries: [wentOut], ...handover });
  assert.deepEqual(plan.put.deliveries, []);
  // Kept here and stamped anew, as this computer sends now, so it wins on the others too.
  assert.deepEqual(plan.restamp.deliveries, ['d1']);
  // On a computer that doesn't send, kept as well, and left for the sender to stamp.
  const watcher = guardPlan({ put: { deliveries: [backwards] }, remove: {}, posts: [post], deliveries: [wentOut], ...SENDER('c3') });
  assert.deepEqual([watcher.put.deliveries, watcher.restamp.deliveries], [[], undefined]);
});

test('a row deleted here while a sync ran stays deleted, and one changed here meanwhile stays as changed', () => {
  const incoming = { id: 'p1', caption: 'Changed elsewhere', syncAt: 10 };
  const read = { id: 'p1', caption: 'As the merge read it', syncAt: 7 };
  // New here: written.
  assert.equal(stillWritten(incoming, undefined, undefined, undefined), true);
  // Here when the merge read this computer's rows and gone now: deleted since, its deletion still on its way.
  assert.equal(stillWritten(incoming, undefined, read, undefined), false);
  // Deleted here after the version that came was made, the deletion noted.
  assert.equal(stillWritten(incoming, undefined, undefined, 12), false);
  assert.equal(stillWritten(incoming, undefined, undefined, 10), false);
  // A change made elsewhere after a deletion brings the row back.
  assert.equal(stillWritten(incoming, undefined, undefined, 8), true);
  // Changed here since the merge read it: kept as it is here.
  assert.equal(stillWritten(incoming, { ...read, caption: 'Changed here', syncAt: 11 }, read, undefined), false);
  // As the merge read it: written, even when what came carries the older stamp (a delivery that went out, by rank).
  assert.equal(stillWritten(incoming, read, read, undefined), true);
  assert.equal(stillWritten({ ...incoming, syncAt: 5 }, read, read, undefined), true);
  // Made here meanwhile: the newer stays.
  assert.equal(stillWritten(incoming, { id: 'p1', syncAt: 11 }, undefined, undefined), false);
  assert.equal(stillWritten(incoming, { id: 'p1', syncAt: 9 }, undefined, undefined), true);
});

test("a computer writes its document when the place's copy says something else, but not again while GitHub's list catches up", () => {
  const last: LastWrite = { owner: 'github:1', said: 'new', replaced: 'old', at: NOW };
  const ask = (said: string, there: string | null, now = NOW + 5_000, owner = 'github:1', previous: LastWrite | null = last) => writesDocument({ owner, said, there, last: previous, now });
  assert.equal(ask('new', 'new'), false);
  // The list still names the copy the last write replaced: not written again yet, and put right when it
  // still does a minute on.
  assert.equal(ask('new', 'old'), false);
  assert.equal(ask('new', 'old', NOW + 61_000), true);
  // A write called off that landed later never looks like that copy: put right at once.
  assert.equal(ask('new', 'landed late'), true);
  // Something new here, another account, a first write.
  assert.equal(ask('newer', 'old'), true);
  assert.equal(ask('new', 'old', NOW + 5_000, 'google:2'), true);
  assert.equal(ask('new', null, NOW, 'github:1', null), true);
  // Just after the first write, the list may not name the document yet.
  assert.equal(ask('new', null, NOW + 5_000, 'github:1', { ...last, replaced: null }), false);
});

test('a file that failed to come down waits behind the others, so one that keeps failing never holds up the rest', () => {
  const MB = 1024 * 1024;
  const files = [{ id: 'big', size: 310 * MB }, { id: 'small', size: MB }];
  assert.deepEqual(filesToFetch(files, 300 * MB), ['big']);
  assert.deepEqual(filesToFetch(files, 300 * MB, new Map([['big', 1]])), ['small']);
  // Once the rest came, it is tried again, alone.
  assert.deepEqual(filesToFetch([files[0]], 300 * MB, new Map([['big', 3]])), ['big']);
  // Fewest failures first, and in their order otherwise.
  assert.deepEqual(filesToFetch([{ id: 'a', size: 1 }, { id: 'b', size: 1 }, { id: 'c', size: 1 }, { id: 'd', size: 1 }], 300 * MB, new Map([['a', 2], ['b', 1]])), ['c', 'd', 'b', 'a']);
});

test("the sync clock never stamps a change before one it has seen, whatever this computer's clock says", () => {
  const realNow = Date.now;
  let clock = NOW;
  Date.now = () => clock;
  try {
    assert.ok(nextSyncStamp() >= NOW);
    // A version from a computer whose clock runs an hour fast.
    sawSyncStamp(NOW + 3_600_000);
    const after = nextSyncStamp();
    assert.ok(after > NOW + 3_600_000);
    // This computer's clock set back a minute: still after every stamp so far.
    clock -= 60_000;
    assert.ok(nextSyncStamp() > after);
    // A change is always after the version it replaces.
    assert.ok(nextSyncStamp(NOW + 7_200_000) > NOW + 7_200_000);
    // A stamp from a clock years ahead is broken, and isn't followed.
    sawSyncStamp(NOW + 10 * 365 * DAY);
    nextSyncStamp(NOW + 10 * 365 * DAY);
    assert.ok(nextSyncStamp() < NOW + 365 * DAY);
  } finally {
    Date.now = realNow;
  }
});

test('a request past its deadline is called off, not left running', async () => {
  let calledOff = false;
  await assert.rejects(
    within((signal) => new Promise<never>(() => signal.addEventListener('abort', () => (calledOff = true))), 20),
    SyncTimeoutError
  );
  assert.equal(calledOff, true);
  assert.equal(await within(async () => 'answered', 1_000), 'answered');
});
