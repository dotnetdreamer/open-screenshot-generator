// Codex's default model and its queue. A new chat starts on GPT-6.2-Sol when
// the login lists it and on Codex's own default when it does not. Messages
// sent while Codex works wait in the app and go out one turn at a time.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  CODEX_READY,
  CODEX_THREAD,
  answers,
  callsTo,
  codexTurns,
  defaults,
  endCodexTurn,
  lastCodexStart,
  notify,
  operations,
  playCodex,
  resetAnswers,
  rows,
  settle,
  storage,
} from './helpers/claudeDesktop';
import { claudeAgent } from '@/lib/claudeCode/store';
import { toAgentPanelView } from '@/lib/claudeCode/view';

const snap = () => claudeAgent.getSnapshot();
const view = () => toAgentPanelView(snap(), null);
const userTexts = () => snap().session.items.flatMap((item) => (item.kind === 'user' ? [item.text] : []));
const noticeTexts = () => snap().session.items.flatMap((item) => (item.kind === 'notice' ? [item.text] : []));
const queued = () => snap().queue.map((item) => [item.text, item.state]);
const flush = async () => {
  for (let i = 0; i < 3; i++) await new Promise((resolve) => setImmediate(resolve));
};
const started = (id: string) => notify('turn/started', { threadId: CODEX_THREAD, turn: { id, status: 'inProgress', items: [] } });
const completed = (id: string, status = 'completed') =>
  notify('turn/completed', { threadId: CODEX_THREAD, turn: { id, status, items: [], durationMs: 900 } });

const SOL = { id: 'gpt-6.2-sol', displayName: 'GPT-6.2-Sol', efforts: ['low', 'medium', 'high', 'xhigh', 'max'], defaultEffort: 'medium', isDefault: false };

test('a login with GPT-6.2-Sol starts every new chat on it', async () => {
  answers.abs_codex_detect = () => ({ ...CODEX_READY, models: [...CODEX_READY.models, SOL] });
  claudeAgent.subscribe(() => {});
  // Before detection the menu names it rather than showing its id.
  assert.equal(view().codexModels.find((model) => model.value === 'gpt-6.2-sol')?.label, 'GPT-6.2-Sol');
  await claudeAgent.newChat({ projectId: 'c1', projectName: 'C1' }, { agent: 'codex' });
  assert.equal(snap().codexModel, 'gpt-6.2-sol');
  await claudeAgent.send({ text: 'Make it dark' });
  assert.equal(lastCodexStart().model, 'gpt-6.2-sol');
  assert.equal(codexTurns().at(-1)!.model, 'gpt-6.2-sol');
  assert.equal(codexTurns().at(-1)!.effort, 'max', 'it takes Max');
  endCodexTurn('turn-1');
  assert.equal(snap().codexModel, 'gpt-6.2-sol');

  claudeAgent.setCodexModel('default');
  assert.equal(storage.get('osg-codex-agent-model'), 'default', 'saved by name, not as nothing');
  await claudeAgent.newChat({ projectId: 'c1', projectName: 'C1' }, { agent: 'codex' });
  assert.equal(snap().codexModel, 'gpt-6.2-sol');
});

test("a login without it runs Codex's own default instead", async () => {
  answers.abs_codex_detect = () => CODEX_READY;
  await claudeAgent.detectCodex(true);
  assert.equal(snap().codexModel, 'default', 'Codex would refuse a model the login lacks');
  assert.equal(snap().startCodexModel, 'default');
  assert.equal(storage.get('osg-codex-agent-model'), 'default');
  await claudeAgent.newChat({ projectId: 'c2', projectName: 'C2' }, { agent: 'codex' });
  assert.equal(snap().codexModel, 'default');
  // A pick of another model stays.
  claudeAgent.setCodexModel('gpt-6-luna');
  await claudeAgent.detectCodex(true);
  assert.equal(snap().codexModel, 'gpt-6-luna');
});

test('messages sent while Codex works wait in the app, then go out a turn at a time', async () => {
  await claudeAgent.newChat({ projectId: 'c3', projectName: 'C3' }, { agent: 'codex' });
  await claudeAgent.send({ text: 'First' });
  started('turn-a');
  const turns = codexTurns().length;
  await claudeAgent.send({ text: 'Second' });
  await claudeAgent.send({ text: 'Third' });
  assert.equal(codexTurns().length, turns, 'nothing goes to Codex mid-turn');
  assert.deepEqual(queued(), [
    ['Second', 'held'],
    ['Third', 'held'],
  ]);
  assert.equal(view().steerable, false);
  assert.equal(userTexts().at(-1), 'First');

  completed('turn-a');
  await settle();
  assert.equal(codexTurns().length, turns + 1);
  assert.equal(codexTurns().at(-1)!.text, 'Second');
  assert.equal(userTexts().at(-1), 'Second');
  assert.deepEqual(queued(), [['Third', 'held']]);
  assert.equal(snap().session.status, 'working');

  endCodexTurn('turn-b');
  await settle();
  assert.equal(codexTurns().at(-1)!.text, 'Third');
  assert.deepEqual(snap().queue, []);
  endCodexTurn('turn-c');
  await settle();
  assert.equal(snap().session.status, 'ready');
  assert.equal(codexTurns().length, turns + 2);
});

test('a held message can be taken back before it goes', async () => {
  await claudeAgent.send({ text: 'Busy' });
  started('turn-d');
  await claudeAgent.send({ text: 'Changed my mind' });
  const id = snap().queue[0].id;
  assert.equal(claudeAgent.unqueue(id), true);
  assert.deepEqual(snap().queue, []);
  const turns = codexTurns().length;
  completed('turn-d');
  await settle();
  assert.equal(codexTurns().length, turns, 'nothing left to send');
  assert.equal(snap().session.status, 'ready');
});

test('Stop asks Codex to end the turn, and nothing queued goes out after it', async () => {
  await claudeAgent.send({ text: 'Long one' });
  started('turn-e');
  await claudeAgent.send({ text: 'Queued' });
  const asked = callsTo('abs_codex_interrupt').length;
  const turns = codexTurns().length;
  await claudeAgent.stop();
  assert.deepEqual(snap().queue, [], 'the panel puts it back in the box');
  assert.equal(callsTo('abs_codex_interrupt').length, asked + 1);
  assert.equal(snap().stopping, true);
  completed('turn-e', 'interrupted');
  await settle();
  assert.equal(codexTurns().length, turns);
  assert.equal(snap().session.status, 'ready');
  assert.equal(snap().stopping, false);
  assert.equal(noticeTexts().at(-1), 'Stopped');
});

test('Stop before Codex starts the turn ends it at once', async () => {
  await claudeAgent.send({ text: 'Hangs before it starts' });
  const id = lastCodexStart().spawnId;
  const asked = callsTo('abs_codex_interrupt').length;
  await claudeAgent.stop();
  await flush();
  assert.equal(snap().session.status, 'stopped');
  assert.equal(noticeTexts().at(-1), 'Stopped');
  assert.equal(callsTo('abs_codex_stop').at(-1)!.args.spawnId, id);
  assert.equal(callsTo('abs_codex_interrupt').length, asked);
});

test('a message sent while Codex stops goes out once the turn has ended', async () => {
  await claudeAgent.send({ text: 'Long two' });
  started('turn-f');
  await claudeAgent.stop();
  assert.equal(snap().stopping, true);
  const turns = codexTurns().length;
  await claudeAgent.send({ text: 'Instead' });
  assert.deepEqual(queued(), [['Instead', 'held']]);
  assert.equal(codexTurns().length, turns, 'nothing goes to a turn that is stopping');
  completed('turn-f', 'interrupted');
  await settle();
  assert.equal(noticeTexts().at(-1), 'Stopped');
  assert.equal(codexTurns().length, turns + 1);
  assert.equal(codexTurns().at(-1)!.text, 'Instead');
  assert.equal(userTexts().at(-1), 'Instead');
  assert.deepEqual(snap().queue, []);
  assert.equal(snap().session.status, 'working');
  endCodexTurn('turn-g');
  await settle();
  assert.equal(snap().session.status, 'ready');

  // Codex quitting while it stops sends it too, to a new process on the same thread.
  await claudeAgent.send({ text: 'Long three' });
  started('turn-h');
  const dead = lastCodexStart().spawnId;
  await claudeAgent.stop();
  await claudeAgent.send({ text: 'After it quit' });
  playCodex({ kind: 'exit', code: 1, stderrTail: [] }, dead);
  await settle();
  assert.equal(noticeTexts().at(-1), 'Stopped');
  assert.notEqual(lastCodexStart().spawnId, dead);
  assert.equal(lastCodexStart().resume, CODEX_THREAD);
  assert.equal(codexTurns().at(-1)!.text, 'After it quit');
  assert.deepEqual(snap().queue, []);
  endCodexTurn('turn-i');
  await settle();
  assert.equal(snap().session.status, 'ready');
});

test('a reopened Codex chat is back on the model picked for it', async () => {
  answers.abs_codex_detect = () => ({ ...CODEX_READY, models: [...CODEX_READY.models, SOL] });
  await claudeAgent.detectCodex(true);
  await claudeAgent.newChat({ projectId: 'c9', projectName: 'C9' }, { agent: 'codex' });
  claudeAgent.setCodexModel('gpt-6-luna');
  await claudeAgent.send({ text: 'On Luna' });
  assert.equal(codexTurns().at(-1)!.model, 'gpt-6-luna');
  endCodexTurn('turn-l1');
  await settle();
  const lunaChat = snap().chat.id!;

  await claudeAgent.newChat({ projectId: 'c9', projectName: 'C9' }, { agent: 'codex' });
  assert.equal(snap().codexModel, 'gpt-6.2-sol');
  assert.equal(rows.get(lunaChat)?.pickedModel, 'gpt-6-luna');
  assert.equal(await claudeAgent.openChat(lunaChat), true);
  assert.equal(snap().codexModel, 'gpt-6-luna');
  assert.equal(storage.get('osg-codex-agent-model'), 'gpt-6-luna');
  await claudeAgent.send({ text: 'Still on Luna' });
  assert.equal(codexTurns().at(-1)!.model, 'gpt-6-luna');
  endCodexTurn('turn-l2');
  await settle();

  // One saved on GPT-6.2-Sol goes to Codex's own default on a login without it.
  await claudeAgent.newChat({ projectId: 'c9', projectName: 'C9' }, { agent: 'codex' });
  await claudeAgent.send({ text: 'On Sol' });
  endCodexTurn('turn-s1');
  await settle();
  const solChat = snap().chat.id!;
  await claudeAgent.openChat(lunaChat);
  answers.abs_codex_detect = () => CODEX_READY;
  await claudeAgent.detectCodex(true);
  assert.equal(rows.get(solChat)?.pickedModel, 'gpt-6.2-sol');
  assert.equal(await claudeAgent.openChat(solChat), true);
  assert.equal(snap().codexModel, 'default');

  // A chat saved before picks were kept says only which model its
  // conversation started on, and a turn could have asked for another since,
  // so the pick on screen stays.
  claudeAgent.setCodexModel('gpt-6.1-sol');
  rows.set('old-codex', {
    id: 'old-codex',
    agent: 'codex',
    sessionId: CODEX_THREAD,
    projectId: 'c9',
    projectName: 'C9',
    title: 'Older',
    model: 'gpt-6-luna',
    createdAt: 1,
    updatedAt: 2,
    items: [{ kind: 'user', id: 'u-old-codex', text: 'Older', attachments: 0, at: 1 }],
  });
  assert.equal(await claudeAgent.openChat('old-codex'), true);
  assert.equal(snap().codexModel, 'gpt-6.1-sol');
  assert.equal(view().nextModel, 'gpt-6.1-sol', 'the header names the pick');
});

test("Codex's default model goes by name, so a turn after one on another model is back on it", async () => {
  answers.abs_codex_detect = () => CODEX_READY;
  await claudeAgent.detectCodex(true);
  await claudeAgent.newChat({ projectId: 'c12', projectName: 'C12' }, { agent: 'codex' });
  assert.equal(snap().codexModel, 'default');
  assert.equal(view().nextModel, 'gpt-6.1-sol', 'the model the login lists as its default');
  await claudeAgent.send({ text: 'On the default' });
  assert.equal(lastCodexStart().model, undefined, "the conversation starts on Codex's own default");
  assert.equal(codexTurns().at(-1)!.model, 'gpt-6.1-sol');
  endCodexTurn('turn-n1');
  await settle();

  claudeAgent.setCodexModel('gpt-6-luna');
  assert.equal(view().nextModel, 'gpt-6-luna');
  await claudeAgent.send({ text: 'On Luna' });
  assert.equal(codexTurns().at(-1)!.model, 'gpt-6-luna');
  assert.equal(snap().session.model, 'gpt-6-luna', 'the chat keeps the model its last turn ran');
  endCodexTurn('turn-n2');
  await settle();

  // Codex keeps a turn's model for the turns after it, so one that named
  // none would stay on Luna.
  claudeAgent.setCodexModel('default');
  assert.equal(view().nextModel, 'gpt-6.1-sol', 'not Luna');
  await claudeAgent.send({ text: 'Back on the default' });
  assert.equal(codexTurns().at(-1)!.model, 'gpt-6.1-sol');
  assert.equal(snap().session.model, 'gpt-6.1-sol');
  endCodexTurn('turn-n3');
  await settle();
  const run = (words: string) => [...operations.values()].find((operation) => operation.instruction === words);
  assert.deepEqual(
    ['On the default', 'On Luna', 'Back on the default'].map((words) => run(words)?.status && run(words)?.model),
    ['gpt-6.1-sol', 'gpt-6-luna', 'gpt-6.1-sol'],
    'the run log names the model each turn ran on'
  );
  const chatId = snap().chat.id!;
  await claudeAgent.newChat({ projectId: 'c12', projectName: 'C12' }, { agent: 'codex' });
  assert.equal(rows.get(chatId)?.model, 'gpt-6.1-sol');
  assert.equal(rows.get(chatId)?.modelPick, 'default');
});

test('a message sent after a Stop that came while Codex was starting waits for the start', async () => {
  answers.abs_codex_detect = () => CODEX_READY;
  await claudeAgent.newChat({ projectId: 'c10', projectName: 'C10' }, { agent: 'codex' });
  // Rust knows a process only once its start is over, and refuses a turn for it before then.
  const up = new Set<string>();
  let release = () => {};
  answers.abs_codex_start = (args) =>
    new Promise((resolve) => {
      release = () => {
        up.add(args.args.spawnId);
        resolve(defaults.abs_codex_start(args));
      };
    });
  answers.abs_codex_send = (args) => {
    if (!up.has(args.spawnId)) throw new Error('That Codex session has ended');
    return null;
  };
  try {
    const starts = callsTo('abs_codex_start').length;
    const first = claudeAgent.send({ text: 'Slow to start' });
    await flush();
    assert.equal(callsTo('abs_codex_start').length, starts + 1);
    const id = lastCodexStart().spawnId;
    await claudeAgent.stop();
    assert.equal(noticeTexts().at(-1), 'Stopped');
    assert.equal(snap().session.status, 'ready', 'left to start, for the next message');
    const turns = codexTurns().length;
    const second = claudeAgent.send({ text: 'Once it is up' });
    await flush();
    assert.equal(codexTurns().length, turns, 'nothing goes before Codex is up');
    release();
    await Promise.all([first, second]);
    await settle();
    assert.equal(callsTo('abs_codex_start').length, starts + 1, 'one process for both');
    assert.deepEqual(
      callsTo('abs_codex_send').slice(-1).map((entry) => [entry.args.spawnId, entry.args.turn.text]),
      [[id, 'Once it is up']]
    );
    assert.equal(codexTurns().length, turns + 1, 'the stopped message never goes');
    assert.equal(noticeTexts().at(-1), 'Stopped', 'and nothing failed');
    assert.equal(snap().session.status, 'working');
    endCodexTurn('turn-u1');
    await settle();
    assert.equal(snap().session.status, 'ready');
  } finally {
    resetAnswers();
  }
});
