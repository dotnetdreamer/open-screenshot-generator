// Approval, as plan.video has it: a post can wait for an OK before it goes
// out. Here the one who approves is the person in the app; an AI agent
// working through the Social tools can ask for approval but never give it.
//
// While a post waits it is a draft, so nothing goes out, not even with Post
// now. Approving it schedules it for its time. A time that passed while it
// waited isn't sent late: the post stays an approved draft until it gets a
// new one. Sending it back carries a note, and the post shows "Changes
// requested" until it is changed and asked for again. Stopping the request
// makes it a plain draft. Every step is kept with who and when.
//
// Pure: each step takes a post and gives back the post to save.

import type { ApprovalEvent, SocialPost } from './types';

type Who = ApprovalEvent['by'];

/** A post sent less than a minute ahead would go out at once; approving never does that. */
const AHEAD = 60_000;

function logged(post: SocialPost, event: ApprovalEvent): ApprovalEvent[] {
  return [...(post.approvalLog ?? []), event];
}

/** Asks for approval, or asks again after changes: the post waits as a draft and keeps its time. */
export function askForApproval(post: SocialPost, by: Who, now: number): SocialPost {
  return { ...post, state: 'draft', approval: { status: 'waiting' }, approvalLog: logged(post, { at: now, by, action: 'asked' }) };
}

/**
 * Approves it. It is scheduled for its time when that is still ahead (a
 * series always: its runs from now on go out). Otherwise it stays an
 * approved draft for the person to give a new time.
 */
export function approvePost(post: SocialPost, now: number): { post: SocialPost; scheduled: boolean } {
  const approvalLog = logged(post, { at: now, by: 'you', action: 'approved' });
  const ahead = post.at !== null && (!!post.repeat || post.at >= now + AHEAD);
  return { post: { ...post, state: ahead ? 'scheduled' : 'draft', approval: undefined, approvalLog }, scheduled: ahead };
}

/** Sends it back with a note. It stays a draft showing "Changes requested" until it is changed and asked for again. */
export function requestChanges(post: SocialPost, note: string, now: number): SocialPost {
  const words = note.trim() || undefined;
  return { ...post, state: 'draft', approval: { status: 'changes', note: words }, approvalLog: logged(post, { at: now, by: 'you', action: 'changes', note: words }) };
}

/** Stops asking: a plain draft again. */
export function stopAsking(post: SocialPost, by: Who, now: number): SocialPost {
  return { ...post, state: 'draft', approval: undefined, approvalLog: logged(post, { at: now, by, action: 'stopped' }) };
}

/** An approved post whose time passed while it waited: a draft until it gets a new time. */
export function approvedWithoutTime(post: Pick<SocialPost, 'state' | 'approval' | 'approvalLog'>): boolean {
  const last = post.approvalLog?.[post.approvalLog.length - 1];
  return post.state === 'draft' && !post.approval && last?.action === 'approved';
}

/** One step of the history in plain words, for the post's details. */
export function describeApprovalEvent(event: ApprovalEvent): string {
  const who = event.by === 'agent' ? 'An AI agent' : 'You';
  switch (event.action) {
    case 'asked':
      return `${who} asked for approval`;
    case 'approved':
      return `${who} approved it`;
    case 'changes':
      return event.note ? `${who} asked for changes: ${event.note}` : `${who} asked for changes`;
    case 'stopped':
      return `${who} stopped asking for approval`;
  }
}
