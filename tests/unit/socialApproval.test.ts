// Social: approval, as plan.video has it. A post waits as a draft, so
// nothing goes out; approving schedules it for its time, unless that passed
// while it waited; sending it back carries a note; stopping makes it a plain
// draft; every step is kept with who and when. The calendar shows "Needs
// approval" and "Changes requested", and they count as drafts in its filter.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { approvePost, approvedWithoutTime, askForApproval, describeApprovalEvent, requestChanges, stopAsking } from '@/lib/social/approval';
import { matchesFilter, runStatus } from '@/lib/social/status';
import type { SocialPost } from '@/lib/social/types';

const MINUTE = 60_000;
const NOW = Date.UTC(2030, 2, 18, 12, 0);

function post(extra: Partial<SocialPost> = {}): SocialPost {
  return {
    id: 'p',
    workspaceId: 'w',
    state: 'scheduled',
    at: NOW + 60 * MINUTE,
    timeZone: 'UTC',
    timing: 'set',
    kind: 'post',
    accountIds: ['a'],
    caption: 'Hello',
    media: [],
    networks: {},
    followUps: [],
    repeat: null,
    createdAt: 0,
    updatedAt: 0,
    ...extra,
  };
}

test('asking for approval keeps the post back as a draft with its time, and says who asked', () => {
  const asked = askForApproval(post(), 'agent', NOW);
  assert.equal(asked.state, 'draft', 'a draft never goes out');
  assert.equal(asked.at, NOW + 60 * MINUTE);
  assert.deepEqual(asked.approval, { status: 'waiting' });
  assert.deepEqual(asked.approvalLog, [{ at: NOW, by: 'agent', action: 'asked' }]);
  assert.equal(describeApprovalEvent(asked.approvalLog![0]), 'An AI agent asked for approval');
});

test('approving schedules it for its time; a time that passed while it waited is not sent late', () => {
  const waiting = askForApproval(post(), 'you', NOW);
  const ahead = approvePost(waiting, NOW + MINUTE);
  assert.equal(ahead.scheduled, true);
  assert.equal(ahead.post.state, 'scheduled');
  assert.equal(ahead.post.approval, undefined);
  assert.equal(ahead.post.approvalLog?.at(-1)?.action, 'approved');

  const late = approvePost(waiting, NOW + 2 * 60 * MINUTE);
  assert.equal(late.scheduled, false);
  assert.equal(late.post.state, 'draft');
  assert.equal(approvedWithoutTime(late.post), true);
  // Less than a minute ahead would go out at once: that waits for a new time too.
  assert.equal(approvePost(waiting, NOW + 60 * MINUTE - 30_000).scheduled, false);
  // A series goes out from its next run on.
  const series = askForApproval(post({ at: NOW - 3 * 24 * 60 * MINUTE, repeat: { every: 'day', interval: 1, paused: false, skipped: [] } }), 'you', NOW);
  assert.equal(approvePost(series, NOW).scheduled, true);
});

test('sending it back carries the note, asking again clears it, and stopping makes a plain draft', () => {
  const back = requestChanges(askForApproval(post(), 'agent', NOW), '  Shorter, please  ', NOW + MINUTE);
  assert.equal(back.state, 'draft');
  assert.deepEqual(back.approval, { status: 'changes', note: 'Shorter, please' });
  assert.equal(describeApprovalEvent(back.approvalLog!.at(-1)!), 'You asked for changes: Shorter, please');
  const again = askForApproval(back, 'agent', NOW + 2 * MINUTE);
  assert.deepEqual(again.approval, { status: 'waiting' });
  assert.deepEqual(
    again.approvalLog!.map((event) => event.action),
    ['asked', 'changes', 'asked']
  );
  const stopped = stopAsking(again, 'you', NOW + 3 * MINUTE);
  assert.equal(stopped.approval, undefined);
  assert.equal(stopped.state, 'draft');
  assert.equal(approvedWithoutTime(stopped), false);
  assert.equal(describeApprovalEvent(stopped.approvalLog!.at(-1)!), 'You stopped asking for approval');
});

test('the calendar shows a post waiting or sent back, and counts it with the drafts', () => {
  const run = { at: NOW + 60 * MINUTE, skipped: false, paused: false };
  const waiting = askForApproval(post(), 'you', NOW);
  assert.equal(runStatus(waiting, run, [], ['a'], NOW), 'approval');
  assert.equal(runStatus(requestChanges(waiting, 'x', NOW), run, [], ['a'], NOW), 'changes');
  assert.equal(matchesFilter('approval', 'draft'), true);
  assert.equal(matchesFilter('changes', 'draft'), true);
  assert.equal(matchesFilter('approval', 'scheduled'), false);
});
