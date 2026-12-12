// The models a new chat starts on, Stop, and messages sent while Claude Code
// works, driven through the store with the desktop stand-in. Claude Code
// echoes each message as it reads it (--replay-user-messages, shaped as
// 2.1.285 prints it), and that is when a queued one joins the transcript.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  SESSION,
  answers,
  callsTo,
  defaults,
  endTurn,
  exitClaude,
  lastStart,
  operations,
  play,
  resetAnswers,
  rows,
  sentTexts,
  settle,
  storage,
} from './helpers/claudeDesktop';
import { claudeAgent } from '@/lib/claudeCode/store';
import { toAgentPanelView } from '@/lib/claudeCode/view';
import { claudeModelPickFor, reportedModelFor, type ClaudeModelChoice } from '@/lib/claudeCode/types';

const snap = () => claudeAgent.getSnapshot();
const view = () => toAgentPanelView(snap(), null);
const userTexts = () => snap().session.items.flatMap((item) => (item.kind === 'user' ? [item.text] : []));
const noticeTexts = () => snap().session.items.flatMap((item) => (item.kind === 'notice' ? [item.text] : []));
const lines = () => callsTo('abs_claude_send').map((entry) => JSON.parse(String(entry.args.line)));
const interrupts = () => lines().filter((line) => line.type === 'control_request' && line.request?.subtype === 'interrupt');
const stops = () => callsTo('abs_claude_stop').map((entry) => entry.args.spawnId as string);
const queued = () => snap().queue.map((item) => [item.text, item.state]);
/** The transport reaches Rust a few promises later. Not a timer, so it runs under a mocked clock too. */
const flush = async () => {
  for (let i = 0; i < 3; i++) await new Promise((resolve) => setImmediate(resolve));
};

const init = (uuid: string) => ({
  type: 'system',
  subtype: 'init',
  session_id: SESSION,
  model: 'claude-opus-5-5',
  mcp_servers: [{ name: 'osg-editor', status: 'connected' }],
  uuid,
});
/** The echo of a message Claude Code has just read: the words as they went out, and the time they were written. */
const echo = (text: string) => ({
  type: 'user',
  message: { role: 'user', content: [{ type: 'text', text }] },
  session_id: SESSION,
  parent_tool_use_id: null,
  uuid: `echo-${text}`,
  timestamp: '2026-12-12T16:09:23.289Z',
  isReplay: true,
});
const toolUse = (id: string) => ({
  type: 'assistant',
  uuid: `a-${id}`,
  message: { id: `m-${id}`, content: [{ type: 'tool_use', id, name: 'mcp__osg-editor__update_element', input: {} }] },
});
const toolResult = (id: string) => ({
  type: 'user',
  uuid: `r-${id}`,
  message: { role: 'user', content: [{ tool_use_id: id, type: 'tool_result', content: [{ type: 'text', text: 'ok' }] }] },
  parent_tool_use_id: null,
  session_id: SESSION,
});
const result = (uuid: string) => ({ type: 'result', subtype: 'success', is_error: false, result: 'done', session_id: SESSION, uuid });
const aborted = (uuid: string) => ({
  type: 'result',
  subtype: 'error_during_execution',
  is_error: true,
  result: 'undefined',
  terminal_reason: 'aborted_streaming',
  session_id: SESSION,
  uuid,
});

/** A turn Claude Code has begun: its init and the echo of its message. */
async function begin(text: string, uuid: string): Promise<void> {
  await claudeAgent.send({ text });
  play(init(`i-${uuid}`));
  play(echo(text));
}

test('every new chat starts on Opus 5.5 by its full name, whatever the last chat ran on', async () => {
  claudeAgent.subscribe(() => {});
  await claudeAgent.newChat({ projectId: 'p1', projectName: 'P1' });
  assert.equal(snap().model, 'claude-opus-5-5');
  assert.equal(view().model, 'claude-opus-5-5');
  assert.equal(snap().codexModel, 'gpt-6.2-sol');
  await claudeAgent.send({ text: 'Make it dark' });
  assert.equal(lastStart().model, 'claude-opus-5-5', 'never the alias, which moves with each new Opus');
  endTurn('m1');

  claudeAgent.setModel('haiku');
  claudeAgent.setCodexModel('gpt-6-luna');
  assert.equal(storage.get('osg-claude-agent-model'), 'haiku');
  await claudeAgent.newChat({ projectId: 'p1', projectName: 'P1' });
  assert.equal(snap().model, 'claude-opus-5-5');
  assert.equal(snap().codexModel, 'gpt-6.2-sol');
  // Saved, so a relaunch puts this chat back on them.
  assert.equal(storage.get('osg-claude-agent-model'), 'claude-opus-5-5');
  assert.equal(storage.get('osg-codex-agent-model'), 'gpt-6.2-sol');

  // The old alias is no pick any more.
  claudeAgent.setModel('opus' as ClaudeModelChoice);
  assert.equal(snap().model, 'claude-opus-5-5');
});

test('the start screen picks for the chat it starts and leaves the chat on screen alone', async () => {
  claudeAgent.setModel('sonnet');
  assert.equal(snap().startModel, 'claude-opus-5-5', 'the start screen offers the default');
  claudeAgent.setStartModel('haiku');
  claudeAgent.setStartCodexModel('gpt-6-luna');
  assert.equal(snap().model, 'sonnet', 'the chat on screen keeps its model');
  assert.equal(snap().codexModel, 'gpt-6.2-sol');

  const { startModel, startCodexModel } = snap();
  await claudeAgent.newChat({ projectId: 'p2', projectName: 'P2' }, { model: startModel, codexModel: startCodexModel });
  assert.equal(snap().model, 'haiku');
  assert.equal(snap().codexModel, 'gpt-6-luna');
  assert.equal(snap().startModel, 'claude-opus-5-5', 'the next start screen offers the default again');
  assert.equal(snap().startCodexModel, 'gpt-6.2-sol');
  claudeAgent.setStartModel('max --tools Bash' as ClaudeModelChoice);
  assert.equal(snap().startModel, 'claude-opus-5-5');
});

test('a reopened chat is back on the model picked for it, so the model it shows is the one it runs', async () => {
  const haiku = 'claude-haiku-4-5-20251001';
  await claudeAgent.newChat({ projectId: 'r1', projectName: 'R1' });
  claudeAgent.setModel('haiku');
  await claudeAgent.send({ text: 'On Haiku' });
  assert.equal(lastStart().model, 'haiku');
  play({ ...init('r1-i'), model: haiku });
  play(result('r1-r'));
  assert.equal(snap().session.model, haiku);
  const haikuChat = snap().chat.id!;

  await claudeAgent.newChat({ projectId: 'r1', projectName: 'R1' });
  assert.equal(snap().model, 'claude-opus-5-5');
  assert.equal(rows.get(haikuChat)?.pickedModel, 'haiku');
  assert.equal(rows.get(haikuChat)?.modelPick, 'haiku');
  assert.equal(await claudeAgent.openChat(haikuChat), true);
  assert.equal(snap().model, 'haiku', 'what the next message asks for');
  assert.equal(view().nextModel, haiku, 'and the header names it, version and all');
  assert.equal(storage.get('osg-claude-agent-model'), 'haiku', 'kept over a relaunch');
  await claudeAgent.send({ text: 'Still on Haiku' });
  assert.equal(lastStart().model, 'haiku');
  assert.equal(lastStart().resume, SESSION);
  play({ ...init('r2-i'), model: haiku });
  play(result('r2-r'));

  // A pick made after the last message goes with the chat too.
  claudeAgent.setModel('sonnet');
  await claudeAgent.newChat({ projectId: 'r1', projectName: 'R1' });
  assert.equal(await claudeAgent.openChat(haikuChat), true);
  assert.equal(snap().model, 'sonnet');
  assert.equal(view().nextModel, null, 'Haiku is not what Sonnet runs, so the header names the pick');

  // A chat saved before picks were goes back to the model it ran, and an
  // Opus before 5.5 to Opus 5.5, as the old Opus pick did.
  const older = (id: string, model: string | null) => {
    rows.set(id, {
      id,
      sessionId: SESSION,
      projectId: 'r1',
      projectName: 'R1',
      title: 'Older',
      model,
      createdAt: 1,
      updatedAt: 2,
      items: [{ kind: 'user', id: `u-${id}`, text: 'Older', attachments: 0, at: 1 }],
    });
  };
  older('old-haiku', haiku);
  older('old-opus', 'claude-opus-4-8');
  older('old-unknown', null);
  assert.equal(await claudeAgent.openChat('old-haiku'), true);
  assert.equal(snap().model, 'haiku');
  assert.equal(view().nextModel, null, 'nothing says Haiku was picked when it ran, so no version is named');
  assert.equal(await claudeAgent.openChat('old-opus'), true);
  assert.equal(snap().model, 'claude-opus-5-5');
  claudeAgent.setModel('fable');
  assert.equal(await claudeAgent.openChat('old-unknown'), true);
  assert.equal(snap().model, 'fable', 'nothing to go back to, so the pick stays');
  await claudeAgent.newChat({ projectId: 'r1', projectName: 'R1' });
});

test('a reported model counts only for the pick it was reported under', () => {
  assert.equal(claudeModelPickFor('claude-haiku-4-5-20251001'), 'haiku');
  assert.equal(claudeModelPickFor('claude-sonnet-5'), 'sonnet');
  assert.equal(claudeModelPickFor('claude-fable-5-2'), 'fable');
  assert.equal(claudeModelPickFor('claude-opus-4-8'), 'claude-opus-5-5');
  assert.equal(claudeModelPickFor('some-other-model'), null);
  assert.equal(claudeModelPickFor(null), null);
  const onHaiku = { model: 'claude-haiku-4-5-20251001', modelPick: 'haiku' };
  assert.equal(reportedModelFor(onHaiku, 'haiku'), 'claude-haiku-4-5-20251001');
  assert.equal(reportedModelFor(onHaiku, 'default'), null, 'a turn on Haiku says nothing about the default');
  assert.equal(reportedModelFor(onHaiku, 'sonnet'), null);
  assert.equal(reportedModelFor({ model: 'claude-opus-5-5', modelPick: null }, 'claude-opus-5-5'), null, 'nobody knows its pick');
  assert.equal(reportedModelFor({ model: null, modelPick: 'haiku' }, 'haiku'), null);
});

test('Your default model after a Haiku turn names no model until a turn on it reports one', async () => {
  const haiku = 'claude-haiku-4-5-20251001';
  await claudeAgent.newChat({ projectId: 'r3', projectName: 'R3' });
  claudeAgent.setModel('haiku');
  await claudeAgent.send({ text: 'Quick one' });
  play({ ...init('d1-i'), model: haiku });
  play(result('d1-r'));
  assert.equal(view().nextModel, haiku);
  const first = lastStart().spawnId;

  claudeAgent.setModel('default');
  assert.equal(view().nextModel, null, 'the header names the pick, not Haiku');
  await claudeAgent.send({ text: 'On the default' });
  assert.notEqual(lastStart().spawnId, first, 'a process of its own');
  // Claude Code resumes a conversation on its last model unless told otherwise.
  assert.equal(lastStart().resume, SESSION);
  assert.equal(lastStart().model, 'default', 'the default by name, or Claude Code stays on Haiku');
  assert.equal(view().nextModel, null, 'still nothing reported for it');
  play({ ...init('d2-i'), model: 'claude-opus-5-5' });
  assert.equal(view().nextModel, 'claude-opus-5-5');
  play(result('d2-r'));
  await settle();
  const run = (words: string) => [...operations.values()].find((operation) => operation.instruction === words);
  assert.equal(run('Quick one')?.model, 'haiku', 'the pick, until Claude Code says which Haiku');
  assert.equal(run('On the default')?.status, 'success');
  assert.equal(run('On the default')?.model, undefined, 'the run log does not put it down to Haiku either');
  const chatId = snap().chat.id!;
  await claudeAgent.newChat({ projectId: 'r3', projectName: 'R3' });
  assert.equal(rows.get(chatId)?.modelPick, 'default', 'saved with the chat');
  assert.equal(await claudeAgent.openChat(chatId), true);
  assert.equal(snap().model, 'default');
  assert.equal(view().nextModel, 'claude-opus-5-5');

  // A new conversation on the default needs no name for it.
  await claudeAgent.newChat({ projectId: 'r3', projectName: 'R3' });
  claudeAgent.setModel('default');
  await claudeAgent.send({ text: 'A fresh one' });
  assert.equal(lastStart().resume, undefined);
  assert.equal(lastStart().model, undefined);
  play({ ...init('d3-i'), model: 'claude-opus-5-5' });
  play(result('d3-r'));
  await settle();
  await claudeAgent.newChat({ projectId: 'r3', projectName: 'R3' });
});

test('Stop before Claude Code begins the turn ends it at once, and the process goes with the message', async () => {
  await claudeAgent.newChat({ projectId: 'p3', projectName: 'P3' });
  await claudeAgent.send({ text: 'Make it dark' });
  const id = lastStart().spawnId;
  const asked = interrupts().length;
  // Nothing from Claude Code yet: it has the message but has not started on it.
  await claudeAgent.stop();
  await flush();
  assert.equal(snap().session.status, 'stopped');
  assert.equal(snap().stopping, false);
  assert.equal(noticeTexts().at(-1), 'Stopped');
  assert.equal(stops().at(-1), id, 'killed, or it would still run the message');
  assert.equal(interrupts().length, asked, 'an interrupt would have had nothing to end');

  // Whatever the killed process still prints changes nothing.
  play(init('late'), id);
  play(result('late'), id);
  assert.equal(snap().session.status, 'stopped');

  // The next message starts a process of its own.
  await claudeAgent.send({ text: 'Try again' });
  assert.notEqual(lastStart().spawnId, id);
  endTurn('s1');
  assert.equal(snap().session.status, 'ready');
});

test('Stop asks a running turn to end once, and a second press ends it at once', async () => {
  await begin('Bigger headline', 's2');
  play(toolUse('t2'));
  const id = lastStart().spawnId;
  const killed = stops().length;
  const asked = interrupts().length;

  await claudeAgent.stop();
  assert.equal(snap().stopping, true);
  assert.equal(view().stopping, true);
  assert.equal(interrupts().length, asked + 1);
  assert.equal(stops().length, killed, 'asked first, which keeps the process warm');

  await claudeAgent.stop();
  await flush();
  assert.equal(interrupts().length, asked + 1, 'one interrupt, however many presses');
  assert.deepEqual(stops().slice(killed), [id], 'the second press ends it now');
  assert.equal(snap().session.status, 'stopped');
  assert.equal(snap().stopping, false);
  assert.equal(noticeTexts().at(-1), 'Stopped');
});

test('an interrupt that lands ends the turn and keeps the process', async () => {
  await begin('Swap the photo', 's3');
  const killed = stops().length;
  await claudeAgent.stop();
  play(aborted('s3-r'));
  assert.equal(snap().session.status, 'ready');
  assert.equal(snap().stopping, false);
  assert.equal(noticeTexts().at(-1), 'Stopped');
  assert.equal(stops().length, killed);
  // The next message goes to the same process.
  const starts = callsTo('abs_claude_start').length;
  await begin('Now the title', 's4');
  assert.equal(callsTo('abs_claude_start').length, starts);
  play(result('s4-r'));
});

test('a message sent mid-turn goes to Claude Code at once and joins the transcript when it is read', async () => {
  await begin('Make it dark', 'q1');
  play(toolUse('qt1'));
  assert.equal(view().steerable, true);

  await claudeAgent.send({ text: 'Also bigger' });
  await settle();
  assert.equal(sentTexts().at(-1), 'Also bigger', 'written straight away');
  assert.deepEqual(queued(), [['Also bigger', 'sent']]);
  assert.equal(userTexts().at(-1), 'Make it dark', 'not in the transcript until Claude Code reads it');
  assert.equal(snap().session.status, 'working');

  // Claude Code reads it once the tool call is done, in the same turn.
  play(toolResult('qt1'));
  play(echo('Also bigger'));
  assert.deepEqual(userTexts().slice(-2), ['Make it dark', 'Also bigger']);
  assert.deepEqual(snap().queue, []);
  assert.equal(snap().session.status, 'working');
  play(result('q1-r'));
  assert.equal(snap().session.status, 'ready');
});

test('a message still unread when the turn ends runs next, as a turn of its own with its own log', async () => {
  await begin('Swap the photo', 'q2');
  await claudeAgent.send({ text: 'Then the title' });
  await settle();
  play(result('q2-r'));
  assert.equal(snap().session.status, 'working', 'Claude Code runs it next');
  assert.deepEqual(queued(), [['Then the title', 'sent']]);

  play(init('q3-i'));
  play(echo('Then the title'));
  assert.equal(userTexts().at(-1), 'Then the title');
  assert.deepEqual(snap().queue, []);
  play(result('q3-r'));
  assert.equal(snap().session.status, 'ready');
  await settle();
  const run = [...operations.values()].find((operation) => operation.instruction === 'Then the title');
  assert.ok(run, 'the queued turn has its own entry in the run log');
  assert.equal(run.status, 'success');
  assert.ok(run.entries.some((entry) => entry.label === 'Claude Code started the turn'));
});

test('Stop with a queued message Claude Code holds ends everything at once', async () => {
  await begin('Long job', 'q4');
  play(toolUse('qt4'));
  await claudeAgent.send({ text: 'Never mind' });
  await settle();
  const id = lastStart().spawnId;
  const asked = interrupts().length;
  await claudeAgent.stop();
  await flush();
  assert.equal(stops().at(-1), id, 'killed: after an interrupt it would run the queued message');
  assert.equal(interrupts().length, asked);
  assert.deepEqual(snap().queue, []);
  assert.equal(snap().session.status, 'stopped');
  assert.equal(noticeTexts().at(-1), 'Stopped');
});

test('a message sent after a model change waits for the turn, then starts the next one on the new model', async () => {
  await begin('Start over', 'q5');
  claudeAgent.setModel('sonnet');
  assert.equal(view().steerable, false, 'the running process is on the old model');
  const written = sentTexts().length;
  await claudeAgent.send({ text: 'On Sonnet' });
  await settle();
  assert.equal(sentTexts().length, written, 'held by the app');
  assert.deepEqual(queued(), [['On Sonnet', 'held']]);

  const starts = callsTo('abs_claude_start').length;
  play(result('q5-r'));
  await settle();
  assert.equal(callsTo('abs_claude_start').length, starts + 1, 'a new process for the new model');
  assert.equal(lastStart().model, 'sonnet');
  assert.equal(lastStart().resume, SESSION);
  assert.equal(sentTexts().at(-1), 'On Sonnet');
  assert.equal(userTexts().at(-1), 'On Sonnet');
  assert.deepEqual(snap().queue, []);
  play(init('q6-i'));
  play(echo('On Sonnet'));
  play(result('q6-r'));
});

test('a held message can be taken back, one Claude Code holds cannot, and the same words twice queue once', async () => {
  await begin('Make it pop', 'q7');
  claudeAgent.setModel('haiku');
  await claudeAgent.send({ text: 'Held' });
  const held = snap().queue[0];
  assert.equal(held.state, 'held');
  assert.equal(claudeAgent.unqueue(held.id), true);
  assert.deepEqual(snap().queue, []);

  claudeAgent.setModel('sonnet');
  await claudeAgent.send({ text: 'Sent' });
  await claudeAgent.send({ text: 'Sent' });
  await settle();
  assert.deepEqual(queued(), [['Sent', 'sent']], 'one message, sent once');
  assert.equal(sentTexts().filter((text) => text === 'Sent').length, 1);
  assert.equal(claudeAgent.unqueue(snap().queue[0].id), false);
  assert.equal(snap().queue.length, 1);
  play(echo('Sent'));
  play(result('q7-r'));
  assert.equal(snap().session.status, 'ready');
});

test('the queue holds ten', async () => {
  await begin('Busy', 'q8');
  for (let index = 1; index <= 10; index++) await claudeAgent.send({ text: `Note ${index}` });
  assert.equal(snap().queue.length, 10);
  await assert.rejects(claudeAgent.send({ text: 'Note 11' }), /10 messages waiting/);
  assert.equal(snap().queue.length, 10);
  await settle();
  for (let index = 1; index <= 10; index++) play(echo(`Note ${index}`));
  assert.deepEqual(snap().queue, []);
  assert.deepEqual(userTexts().slice(-10), Array.from({ length: 10 }, (_, index) => `Note ${index + 1}`));
  play(result('q8-r'));
});

test('queued messages a dead process never read go out with the next one', async () => {
  await begin('Fragile', 'q9');
  await claudeAgent.send({ text: 'After the crash' });
  await settle();
  assert.deepEqual(queued(), [['After the crash', 'sent']]);
  const dead = lastStart().spawnId;
  exitClaude(1, dead, ['Error: boom']);
  await settle();
  assert.notEqual(lastStart().spawnId, dead, 'a new process');
  assert.equal(lastStart().resume, SESSION);
  assert.equal(sentTexts().at(-1), 'After the crash');
  assert.equal(userTexts().at(-1), 'After the crash');
  assert.deepEqual(snap().queue, []);
  assert.equal(snap().session.status, 'working');
  play(init('q10-i'));
  play(echo('After the crash'));
  play(result('q10-r'));
  assert.equal(snap().session.status, 'ready');
});

test('a turn this page never started, from before a reload, still shows as working', async () => {
  await begin('One', 'q11');
  play(result('q11-r'));
  assert.equal(snap().session.status, 'ready');
  // Claude Code starts a turn for a message this page no longer knows about.
  play(init('q12-i'));
  assert.equal(snap().session.status, 'working');
  play(echo('lost in the reload'));
  play(result('q12-r'));
  assert.equal(snap().session.status, 'ready');
});

test('a message sent while Stop winds the turn down goes out once it has stopped', async () => {
  await begin('Busy', 'x1');
  play(toolUse('xt1'));
  const id = lastStart().spawnId;
  await claudeAgent.stop();
  assert.equal(snap().stopping, true);
  const written = sentTexts().length;
  await claudeAgent.send({ text: 'Do this instead' });
  await settle();
  assert.deepEqual(queued(), [['Do this instead', 'held']], 'held: the turn it would join is ending');
  assert.equal(sentTexts().length, written);
  assert.equal(view().steerable, false);

  play(aborted('x1-r'));
  await settle();
  assert.equal(noticeTexts().at(-1), 'Stopped');
  assert.equal(sentTexts().at(-1), 'Do this instead');
  assert.deepEqual(
    snap().session.items.slice(-2).map((item) => (item.kind === 'user' ? item.text : item.kind)),
    ['notice', 'Do this instead'],
    'after the Stopped line'
  );
  assert.deepEqual(snap().queue, []);
  assert.equal(snap().session.status, 'working');
  assert.equal(lastStart().spawnId, id, 'the same process, which the interrupt kept');
  play(init('x2-i'));
  play(echo('Do this instead'));
  play(result('x2-r'));
  assert.equal(snap().session.status, 'ready');
});

test('a message sent while Stop winds the turn down still goes when the process quits instead', async () => {
  await begin('Fragile again', 'x3');
  const dead = lastStart().spawnId;
  await claudeAgent.stop();
  await claudeAgent.send({ text: 'After the quit' });
  exitClaude(143, dead);
  await settle();
  assert.equal(noticeTexts().at(-1), 'Stopped');
  assert.notEqual(lastStart().spawnId, dead);
  assert.equal(lastStart().resume, SESSION);
  assert.equal(sentTexts().at(-1), 'After the quit');
  assert.equal(userTexts().at(-1), 'After the quit');
  assert.deepEqual(snap().queue, []);
  play(init('x4-i'));
  play(echo('After the quit'));
  play(result('x4-r'));
  assert.equal(snap().session.status, 'ready');
});

test('a second Stop takes back a message sent while the turn was stopping', async () => {
  await begin('Busy again', 'x5');
  await claudeAgent.stop();
  await claudeAgent.send({ text: 'Replacement' });
  const written = sentTexts().length;
  await claudeAgent.stop();
  await flush();
  await settle();
  assert.deepEqual(snap().queue, [], 'the panel puts it back in the box');
  assert.equal(sentTexts().length, written);
  assert.equal(snap().session.status, 'stopped');
  assert.equal(noticeTexts().at(-1), 'Stopped');
});

test('a message sent while Stop waits on a conversation Claude Code no longer has starts a fresh one', async () => {
  await claudeAgent.send({ text: 'Where were we' });
  play(echo('Where were we'));
  const old = lastStart().spawnId;
  await claudeAgent.stop();
  await claudeAgent.send({ text: 'Fresh start' });
  play({
    type: 'result',
    subtype: 'error_during_execution',
    is_error: true,
    errors: [`No conversation found with session ID: ${SESSION}`],
    session_id: SESSION,
    uuid: 'r-gone',
  });
  await settle();
  assert.equal(stops().at(-1), old, 'that process quits after its answer, so it is let go');
  assert.notEqual(lastStart().spawnId, old);
  assert.equal(lastStart().resume, undefined, 'a fresh conversation');
  assert.equal(sentTexts().at(-1), 'Fresh start');
  assert.equal(noticeTexts().at(-1), 'Stopped');
  assert.deepEqual(snap().queue, []);
  play(init('x6-i'));
  play(echo('Fresh start'));
  play(result('x6-r'));
  assert.equal(snap().session.status, 'ready');
});

test('a message sent after a Stop that came while Claude Code was starting waits for the start', async () => {
  await claudeAgent.newChat({ projectId: 'p14', projectName: 'P14' });
  // Rust knows a process only once its start is over, and refuses a line for it before then.
  const up = new Set<string>();
  let release = () => {};
  answers.abs_claude_start = (args) =>
    new Promise((resolve) => {
      release = () => {
        up.add(args.args.spawnId);
        resolve(defaults.abs_claude_start(args));
      };
    });
  answers.abs_claude_send = (args) => {
    if (!up.has(args.spawnId)) throw new Error('That Claude Code session has ended');
    return null;
  };
  try {
    const starts = callsTo('abs_claude_start').length;
    const first = claudeAgent.send({ text: 'Slow to start' });
    await flush();
    assert.equal(callsTo('abs_claude_start').length, starts + 1);
    const id = lastStart().spawnId;
    await claudeAgent.stop();
    assert.equal(noticeTexts().at(-1), 'Stopped');
    assert.equal(snap().session.status, 'ready', 'left to start, for the next message');
    const sent = sentTexts().length;
    const second = claudeAgent.send({ text: 'Once it is up' });
    await flush();
    assert.equal(sentTexts().length, sent, 'nothing goes before Claude Code is up');
    release();
    await Promise.all([first, second]);
    await settle();
    assert.equal(callsTo('abs_claude_start').length, starts + 1, 'one process for both');
    assert.deepEqual(sentTexts().slice(sent), ['Once it is up'], 'the stopped message never goes');
    assert.equal(callsTo('abs_claude_send').at(-1)!.args.spawnId, id);
    assert.equal(noticeTexts().at(-1), 'Stopped', 'and nothing failed');
    assert.equal(snap().session.status, 'working');
    play(init('u14-i'));
    play(echo('Once it is up'));
    play(result('u14-r'));
    assert.equal(snap().session.status, 'ready');
  } finally {
    resetAnswers();
  }
});

// Last: the mocked clock takes the store's own timers with it.
test('a turn that does not wind down after Stop is ended once the grace runs out', async (t) => {
  await begin('Slow', 'q13');
  const id = lastStart().spawnId;
  const killed = stops().length;
  t.mock.timers.enable({ apis: ['setTimeout'] });
  await claudeAgent.stop();
  t.mock.timers.tick(2400);
  assert.equal(stops().length, killed, 'still winding down');
  assert.equal(snap().stopping, true);
  t.mock.timers.tick(200);
  await flush();
  assert.deepEqual(stops().slice(killed), [id]);
  assert.equal(snap().session.status, 'stopped');
  assert.equal(noticeTexts().at(-1), 'Stopped');

  // A message sent while it winds down is not lost with it: it goes next,
  // to a new process on the same conversation.
  await claudeAgent.send({ text: 'Slow again' });
  await flush();
  play(init('q14-i'));
  play(echo('Slow again'));
  const second = lastStart().spawnId;
  await claudeAgent.stop();
  await claudeAgent.send({ text: 'Do this instead' });
  await flush();
  assert.deepEqual(queued(), [['Do this instead', 'held']]);
  assert.equal(sentTexts().at(-1), 'Slow again', 'nothing goes to a turn that is stopping');
  const starts = callsTo('abs_claude_start').length;
  t.mock.timers.tick(2600);
  for (let i = 0; i < 5 && sentTexts().at(-1) !== 'Do this instead'; i++) await flush();
  assert.equal(stops().at(-1), second);
  assert.equal(callsTo('abs_claude_start').length, starts + 1);
  assert.equal(lastStart().resume, SESSION);
  assert.equal(sentTexts().at(-1), 'Do this instead');
  assert.deepEqual(
    snap().session.items.slice(-2).map((item) => (item.kind === 'user' ? item.text : item.kind)),
    ['notice', 'Do this instead']
  );
  assert.deepEqual(snap().queue, []);
  assert.equal(snap().session.status, 'working');
  t.mock.timers.reset();
});
