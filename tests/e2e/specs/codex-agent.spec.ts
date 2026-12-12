import { readFileSync } from 'node:fs';
import path from 'node:path';
import { test, expect, type Page } from '../fixtures/test';
import { TauriHarness } from '../fixtures/tauri';

/**
 * The Codex mode of the AI agent, and a Codex chat in the Agent panel.
 *
 * Nothing here starts a real Codex. On the desktop project the IPC is the mock
 * in fixtures/tauri-runtime.ts, so a spec answers `abs_codex_detect`, reads the
 * turns the app sends with `abs_codex_send`, and plays Codex's notifications
 * back through the event codex.rs emits. claude-agent.spec.ts covers what the
 * two agents share (Past chats, the ring, the detached window) for Claude Code.
 */

/** Must match EVENT in src-tauri/src/codex.rs. */
const CODEX_EVENT = 'abs-codex-event';
/** What the IPC mock answers for abs_mcp_bridge_nonce. */
const NONCE = 'e2e-bridge-nonce';
/** The thread the mock's abs_codex_start opens. */
const THREAD = '01a13963-abeb-7f92-b6ea-64f6cb531353';
/** Everything the page may put in abs_codex_start. The brief is built into the app. */
const START_KEYS = ['spawnId', 'model', 'resume', 'pageEpoch'];
const ADD_FOLDER = "Add your app's code folder";

const CODEX_READY = {
  found: true,
  path: '/opt/homebrew/bin/codex',
  version: 'codex-cli 0.162.0',
  loggedIn: true,
  authMethod: 'chatgpt',
  planType: 'plus',
  models: [
    { id: 'gpt-6.1-sol', displayName: 'GPT-6.1-Sol', efforts: ['low', 'medium', 'high', 'xhigh', 'max'], defaultEffort: 'low', isDefault: true },
    { id: 'gpt-6-luna', displayName: 'GPT-6-Luna', efforts: ['low', 'medium'], defaultEffort: 'medium', isDefault: false },
  ],
};

/** A login whose list has the model new chats start on. */
const CODEX_WITH_SOL = {
  ...CODEX_READY,
  models: [
    { id: 'gpt-6.2-sol', displayName: 'GPT-6.2-Sol', efforts: ['low', 'medium', 'high', 'xhigh', 'max'], defaultEffort: 'medium', isDefault: false },
    ...CODEX_READY.models,
  ],
};

/** A 2 by 2 PNG, for the screenshots a message carries. */
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAEElEQVR4nGPQqDgBRAwQCgAk7gWh8YchJQAAAABJRU5ErkJggg==';

function agentDialog(page: Page) {
  return page.getByRole('dialog').filter({ hasText: 'Design with the AI agent' });
}

async function openAgentScreen(page: Page, startDialog: ReturnType<Page['getByRole']>) {
  await startDialog.getByRole('button', { name: /Start with the AI agent/i }).click();
  const dialog = agentDialog(page);
  await expect(dialog).toBeVisible();
  return dialog;
}

async function waitForListener(tauri: TauriHarness, event: string) {
  await expect
    .poll(async () => (await tauri.callsTo('plugin:event|listen')).some((call) => call.args.event === event), {
      timeout: 30_000,
      message: `the app never subscribed to ${event}`,
    })
    .toBe(true);
}

/** What each Codex turn went out with. */
async function turns(tauri: TauriHarness): Promise<Array<{ text: string; images: unknown[]; model?: string; effort?: string }>> {
  return (await tauri.callsTo('abs_codex_send')).map((call) => call.args.turn as never);
}

async function notify(tauri: TauriHarness, spawnId: string, method: string, params: Record<string, unknown>) {
  await tauri.emitFromBackend(CODEX_EVENT, { spawnId, kind: 'notification', method, params, nonce: NONCE });
}

/** From now on the mock answers `cmd` with `answer`, and only once the test calls releaseCommands. */
async function holdCommand(page: Page, cmd: string, answer: unknown) {
  await page.evaluate(
    ({ name, value }) => {
      const state = (window as unknown as { __E2E_TAURI__: { config: { responses: Record<string, unknown>; held?: string[] } } })
        .__E2E_TAURI__;
      state.config.responses[name] = value;
      state.config.held = [...(state.config.held ?? []), name];
    },
    { name: cmd, value: answer }
  );
}

/** Send the answers holdCommand kept back. Returns how many there were. */
function releaseCommands(page: Page): Promise<number> {
  return page.evaluate(() => (window as unknown as { __E2E_TAURI__: { releaseCommands: () => number } }).__E2E_TAURI__.releaseCommands());
}

/** The notifications of a real Codex turn the unit tests replay too, moved onto the mock's thread. */
function recordedTurn(): Array<{ method: string; params: Record<string, unknown> }> {
  const lines = readFileSync(path.join(process.cwd(), 'tests', 'unit', 'fixtures', 'codex', 'tool-turn.jsonl'), 'utf8')
    .split('\n')
    .filter(Boolean)
    .map((line) => JSON.parse(line));
  const recorded: string = lines.find((line) => 'start' in line).start.threadId;
  return lines
    .filter((line) => 'method' in line)
    .map((line) => JSON.parse(JSON.stringify(line).replaceAll(recorded, THREAD)));
}

test.describe('the Codex tab', () => {
  test('comes second, after Claude Code, on both builds', async ({ app, page, isDesktop, tauri }) => {
    const dialog = await openAgentScreen(page, app.startDialog);
    await expect(dialog.getByRole('tab').first()).toHaveText('Claude Code');
    const tab = dialog.getByRole('tab', { name: 'Codex', exact: true });
    await expect(dialog.getByRole('tab').nth(1)).toHaveText('Codex');
    await tab.click();
    await expect(tab).toHaveAttribute('aria-selected', 'true');

    if (isDesktop) {
      // The mock reports no Codex, so the tab explains how to get it.
      await tauri.waitForCall('abs_codex_detect');
      await expect(dialog.getByText('Codex is not installed')).toBeVisible();
      await expect(dialog.getByText('npm install -g @openai/codex')).toBeVisible();
      await expect(dialog.getByRole('button', { name: 'Start with Codex' })).toBeDisabled();
      expect(await tauri.unhandled()).toEqual([]);
    } else {
      await expect(dialog.getByText('Codex runs in the desktop app')).toBeVisible();
      await expect(dialog.getByRole('button', { name: 'Start with Codex' })).toHaveCount(0);
    }
  });
});

test.describe('a Codex run', () => {
  test.use({ tauriConfig: { responses: { abs_codex_detect: CODEX_READY } } });

  test('makes a project, opens a Codex chat in the Agent panel and keeps it going', async ({ app, page, tauri, isDesktop }) => {
    test.skip(!isDesktop, 'Codex runs in the desktop app');

    const dialog = await openAgentScreen(page, app.startDialog);
    await dialog.getByRole('tab', { name: 'Codex', exact: true }).click();
    await expect(dialog.getByText('Codex 0.162.0 is ready')).toBeVisible();
    await expect(dialog.getByText('Uses your ChatGPT Plus plan')).toBeVisible();
    await expect(dialog.locator('#codex-model')).toHaveText("Codex's default model");
    await expect(dialog.locator('#codex-effort')).toHaveText('Max');
    await page.locator('#agent-instruction').fill('Dark set for a habit tracker called Droply');
    await dialog.getByRole('button', { name: 'Start with Codex' }).click();

    await expect(dialog).toBeHidden({ timeout: 30_000 });
    await expect(app.artboards).toHaveCount(1);
    const agentTab = page.getByRole('tab', { name: 'Agent', exact: true });
    await expect(agentTab).toHaveAttribute('aria-selected', 'true');
    const panel = app.activeDockPanel;
    await expect(panel.getByText('Codex', { exact: true }).first()).toBeVisible();

    // The listener goes up before the process, and Claude Code never starts.
    await waitForListener(tauri, CODEX_EVENT);
    const start = await tauri.waitForCall('abs_codex_start');
    const args = start.args.args as Record<string, unknown>;
    expect(START_KEYS).toEqual(expect.arrayContaining(Object.keys(args)));
    expect(args.resume).toBeUndefined();
    expect(args.model).toBeUndefined();
    expect(args.pageEpoch).toBe(1);
    expect(await tauri.callsTo('abs_claude_start')).toHaveLength(0);
    const spawnId = args.spawnId as string;
    expect(spawnId).toMatch(/^cx-/);

    // The first turn: the brief naming the new project, then the words, at Max.
    await expect.poll(async () => (await turns(tauri)).length).toBe(1);
    const [first] = await turns(tauri);
    expect(first.text).toContain('"Droply screenshots"');
    expect(first.text).toContain('Dark set for a habit tracker called Droply');
    expect(first.text).not.toContain('<editor-context>');
    expect(first.effort).toBe('max');
    // Codex's default goes by name: Codex keeps a turn's model for the turns after it.
    expect(first.model).toBe('gpt-6.1-sol');
    await expect(panel.getByText('Working...').first()).toBeVisible();

    // Codex answers with a recorded turn: design calls, a picture, a streamed reply.
    for (const line of recordedTurn()) await notify(tauri, spawnId, line.method, line.params);
    await expect(panel.getByText('I changed the headline on Screen 1 to Track every drop.')).toBeVisible();
    await expect(panel.getByText('Looked at the artboards')).toBeVisible();
    await expect(panel.getByText('Edited an element')).toBeVisible();
    await expect(panel.getByText('GPT-6.1-Sol, max effort')).toBeVisible();
    // Codex reads no code folder, so the panel offers none.
    await expect(panel.getByRole('button', { name: ADD_FOLDER })).toHaveCount(0);

    // A follow-up goes to the same process, with the context and the model picked since.
    await panel.getByRole('button', { name: 'Agent options' }).click();
    await page.getByRole('menuitemradio', { name: 'GPT-6-Luna' }).click();
    await page.keyboard.press('Escape');
    await panel.getByLabel('Message the agent').fill('Make the headline bigger');
    await panel.getByRole('button', { name: 'Send' }).click();
    await expect.poll(async () => (await turns(tauri)).length).toBe(2);
    const second = (await turns(tauri))[1];
    expect(second.text).toMatch(/^<editor-context>/);
    expect(second.text.endsWith('Make the headline bigger')).toBe(true);
    expect(second.model).toBe('gpt-6-luna');
    // Luna goes no higher than medium.
    expect(second.effort).toBe('medium');
    expect(await tauri.callsTo('abs_codex_start')).toHaveLength(1);

    // Stop interrupts the turn and keeps the process.
    await notify(tauri, spawnId, 'turn/started', { threadId: THREAD, turn: { id: 'turn-2', status: 'inProgress', items: [] } });
    await panel.getByRole('button', { name: 'Stop' }).click();
    await tauri.waitForCall('abs_codex_interrupt');
    await notify(tauri, spawnId, 'turn/completed', { threadId: THREAD, turn: { id: 'turn-2', status: 'interrupted', items: [] } });
    await expect(panel.getByText('Stopped', { exact: true })).toBeVisible();
    expect(await tauri.callsTo('abs_codex_stop')).toHaveLength(0);

    // A new chat ends the process and keeps the agent.
    await panel.getByRole('button', { name: 'Start a new chat' }).click();
    await tauri.waitForCall('abs_codex_stop');
    await expect(panel.getByText('Talk to the agent')).toBeVisible();
    await expect(panel.getByRole('radio', { name: 'Codex' })).toHaveAttribute('aria-checked', 'true');

    expect(await tauri.unhandled()).toEqual([]);
  });

  test('Stop puts back every queued screenshot, and a message sent while Codex stops goes once it has', async ({
    app,
    page,
    tauri,
    isDesktop,
  }) => {
    test.skip(!isDesktop, 'Codex runs in the desktop app');

    await app.startBlankProject();
    await app.chooseFromMenu(page.getByTitle('Panel and display options'), 'Chat with Codex');
    const panel = app.activeDockPanel;
    await expect(panel.getByText('Talk to the agent')).toBeVisible();
    const input = panel.getByLabel('Message the agent');
    const send = panel.getByRole('button', { name: 'Send', exact: true });
    const queue = panel.getByRole('list', { name: 'Queued messages' });
    const thumbs = panel.getByRole('button', { name: /^Remove shot-/ });
    const tooMany = 'A message can have up to 4 screenshots. Remove 2 to send';

    await input.fill('Make it dark');
    await send.click();
    const { spawnId } = (await tauri.waitForCall('abs_codex_start')).args.args as { spawnId: string };
    await expect.poll(async () => (await turns(tauri)).length).toBe(1);
    await notify(tauri, spawnId, 'turn/started', { threadId: THREAD, turn: { id: 'turn-1', status: 'inProgress', items: [] } });

    // Two follow-ups with three screenshots each wait for the turn to end.
    for (const [words, first] of [
      ['Use these', 1],
      ['And these', 4],
    ] as const) {
      await panel.locator('input[type="file"]').setInputFiles(
        [first, first + 1, first + 2].map((n) => ({ name: `shot-${n}.png`, mimeType: 'image/png', buffer: Buffer.from(PNG, 'base64') }))
      );
      await expect(thumbs).toHaveCount(3);
      await input.fill(words);
      await send.click();
      await expect(thumbs).toHaveCount(0);
    }
    await expect(queue.getByRole('listitem')).toHaveCount(2);
    expect(await turns(tauri)).toHaveLength(1);

    // Stop puts both back, with all six screenshots, and Send waits until a
    // message's worth is left. The page's clock stands still while Codex
    // stops, so Stop's fallback, which ends a turn 2.5 seconds on, cannot run
    // while the test looks.
    await page.clock.install();
    await page.clock.pauseAt((await page.evaluate(() => Date.now())) + 1000);
    await panel.getByRole('button', { name: 'Stop', exact: true }).click();
    await expect(input).toHaveValue('Use these\n\nAnd these');
    await expect(thumbs).toHaveCount(6);
    await expect(queue).toHaveCount(0);
    await expect(panel.getByText(tooMany)).toBeVisible();
    await expect(send).toBeDisabled();
    await expect(send).toHaveAttribute('title', tooMany);
    await tauri.waitForCall('abs_codex_interrupt');

    // Codex is still stopping, so a message sent now waits until it has.
    await thumbs.first().click();
    await thumbs.first().click();
    await expect(thumbs).toHaveCount(4);
    await expect(panel.getByText(tooMany)).toHaveCount(0);
    await expect(send).toBeEnabled();
    await expect(send).toHaveAttribute('title', 'Send when Codex has stopped');
    await send.click();
    await expect(queue.getByRole('listitem')).toHaveCount(1);
    await expect(panel.getByText('Sent when Codex has stopped')).toBeVisible();
    expect(await turns(tauri)).toHaveLength(1);

    await page.clock.resume();
    await notify(tauri, spawnId, 'turn/completed', { threadId: THREAD, turn: { id: 'turn-1', status: 'interrupted', items: [] } });
    await expect(panel.getByText('Stopped', { exact: true })).toBeVisible();
    await expect.poll(async () => (await turns(tauri)).length).toBe(2);
    const replacement = (await turns(tauri))[1];
    expect(replacement.text.endsWith('Use these\n\nAnd these')).toBe(true);
    expect(replacement.images).toHaveLength(4);
    await expect(queue).toHaveCount(0);
    expect(await tauri.callsTo('abs_codex_start')).toHaveLength(1);

    expect(await tauri.unhandled()).toEqual([]);
  });

  test("Codex's default model goes by name, so a turn after one on another model is back on it", async ({
    app,
    page,
    tauri,
    isDesktop,
  }) => {
    test.skip(!isDesktop, 'Codex runs in the desktop app');

    await app.startBlankProject();
    await app.chooseFromMenu(page.getByTitle('Panel and display options'), 'Chat with Codex');
    const panel = app.activeDockPanel;
    await expect(panel.getByText('Talk to the agent')).toBeVisible();
    const input = panel.getByLabel('Message the agent');
    const send = panel.getByRole('button', { name: 'Send', exact: true });
    const options = panel.getByRole('button', { name: 'Agent options' });
    // A menu opened while the last one is still closing shuts again at once,
    // so each pick waits for its menu to go.
    const pick = async (label: string) => {
      await options.click();
      await page.getByRole('menuitemradio', { name: label, exact: true }).click();
      await expect(page.getByRole('menu')).toHaveCount(0);
    };
    const header = (text: string) => panel.getByText(text, { exact: true });
    const endTurn = async (spawnId: string, id: string) => {
      await notify(tauri, spawnId, 'turn/started', { threadId: THREAD, turn: { id, status: 'inProgress', items: [] } });
      await notify(tauri, spawnId, 'turn/completed', { threadId: THREAD, turn: { id, status: 'completed', items: [], durationMs: 900 } });
    };

    // The login lists GPT-6.1-Sol as its default, and each turn names it.
    await expect(header('GPT-6.1-Sol, max effort')).toBeVisible();
    await input.fill('Make it dark');
    await send.click();
    const { spawnId } = (await tauri.waitForCall('abs_codex_start')).args.args as { spawnId: string };
    await expect.poll(async () => (await turns(tauri)).length).toBe(1);
    expect((await turns(tauri))[0].model).toBe('gpt-6.1-sol');
    await endTurn(spawnId, 'turn-1');

    await pick('GPT-6-Luna');
    await expect(header('GPT-6-Luna, medium effort')).toBeVisible();
    await input.fill('Make it light');
    await send.click();
    await expect.poll(async () => (await turns(tauri)).length).toBe(2);
    expect((await turns(tauri))[1].model).toBe('gpt-6-luna');
    await endTurn(spawnId, 'turn-2');

    // A turn that named no model would stay on Luna.
    await pick("Codex's default model");
    await expect(header('GPT-6.1-Sol, max effort')).toBeVisible();
    await input.fill('Make it blue');
    await send.click();
    await expect.poll(async () => (await turns(tauri)).length).toBe(3);
    expect((await turns(tauri))[2].model).toBe('gpt-6.1-sol');
    await endTurn(spawnId, 'turn-3');
    await expect(header('GPT-6.1-Sol, max effort')).toBeVisible();
    expect(await tauri.callsTo('abs_codex_start')).toHaveLength(1);

    expect(await tauri.unhandled()).toEqual([]);
  });

  test('a message sent after a Stop that came while Codex was starting waits for the start', async ({
    app,
    page,
    tauri,
    isDesktop,
  }) => {
    test.skip(!isDesktop, 'Codex runs in the desktop app');

    await app.startBlankProject();
    await app.chooseFromMenu(page.getByTitle('Panel and display options'), 'Chat with Codex');
    const panel = app.activeDockPanel;
    await expect(panel.getByText('Talk to the agent')).toBeVisible();
    const input = panel.getByLabel('Message the agent');
    const send = panel.getByRole('button', { name: 'Send', exact: true });

    // Codex takes its time to start, and Rust refuses a turn for it until it has.
    await holdCommand(page, 'abs_codex_start', {
      pid: 5151,
      threadId: THREAD,
      resumed: false,
      model: 'gpt-6.1-sol',
      mcpUrl: 'http://127.0.0.1:8722/mcp',
    });
    await input.fill('Make it dark');
    await send.click();
    const { spawnId } = (await tauri.waitForCall('abs_codex_start')).args.args as { spawnId: string };
    await panel.getByRole('button', { name: 'Stop', exact: true }).click();
    await expect(panel.getByText('Stopped', { exact: true })).toBeVisible();

    // The next message waits for that start, then goes to the same process.
    await input.fill('Make it light');
    await send.click();
    await expect(panel.getByText('Make it light', { exact: true })).toBeVisible();
    expect(await turns(tauri)).toHaveLength(0);
    expect(await releaseCommands(page)).toBe(1);
    await expect.poll(async () => (await turns(tauri)).length).toBe(1);
    expect((await turns(tauri))[0].text.endsWith('Make it light')).toBe(true);
    expect((await tauri.callsTo('abs_codex_send'))[0].args.spawnId).toBe(spawnId);
    expect(await tauri.callsTo('abs_codex_start')).toHaveLength(1);
    expect(await tauri.callsTo('abs_codex_stop')).toHaveLength(0);

    await notify(tauri, spawnId, 'turn/started', { threadId: THREAD, turn: { id: 'turn-1', status: 'inProgress', items: [] } });
    await notify(tauri, spawnId, 'item/completed', {
      threadId: THREAD,
      turnId: 'turn-1',
      item: { type: 'agentMessage', id: 'msg-1', text: 'Made it light' },
    });
    await notify(tauri, spawnId, 'turn/completed', { threadId: THREAD, turn: { id: 'turn-1', status: 'completed', items: [], durationMs: 900 } });
    await expect(panel.getByText('Made it light', { exact: true })).toBeVisible();
    await expect(send).toBeVisible();
    await expect(panel.getByText('That Codex session has ended')).toHaveCount(0);

    expect(await tauri.unhandled()).toEqual([]);
  });
});

test.describe('a Codex login that has GPT-6.2-Sol', () => {
  test.use({ tauriConfig: { responses: { abs_codex_detect: CODEX_WITH_SOL } } });

  test('starts every new chat on it, whatever model the last chat ran on', async ({ app, page, tauri, isDesktop }) => {
    test.skip(!isDesktop, 'Codex runs in the desktop app');

    const dialog = await openAgentScreen(page, app.startDialog);
    await dialog.getByRole('tab', { name: 'Codex', exact: true }).click();
    await expect(dialog.getByText('Codex 0.162.0 is ready')).toBeVisible();
    await expect(dialog.locator('#codex-model')).toHaveText('GPT-6.2-Sol');
    await page.locator('#agent-instruction').fill('Dark set for a habit tracker called Droply');
    await dialog.getByRole('button', { name: 'Start with Codex' }).click();
    await expect(dialog).toBeHidden({ timeout: 30_000 });

    const panel = app.activeDockPanel;
    const start = (await tauri.waitForCall('abs_codex_start')).args.args as { spawnId: string; model?: string };
    expect(start.model).toBe('gpt-6.2-sol');
    await expect.poll(async () => (await turns(tauri)).length).toBe(1);
    expect((await turns(tauri))[0].model).toBe('gpt-6.2-sol');
    for (const line of recordedTurn()) await notify(tauri, start.spawnId, line.method, line.params);
    await expect(panel.getByText('GPT-6.2-Sol, max effort')).toBeVisible();

    // A pick in the panel holds for its chat.
    await panel.getByRole('button', { name: 'Agent options' }).click();
    await page.getByRole('menuitemradio', { name: 'GPT-6-Luna' }).click();
    await panel.getByLabel('Message the agent').fill('Make the headline bigger');
    await panel.getByRole('button', { name: 'Send' }).click();
    await expect.poll(async () => (await turns(tauri)).length).toBe(2);
    expect((await turns(tauri))[1].model).toBe('gpt-6-luna');
    await notify(tauri, start.spawnId, 'turn/started', { threadId: THREAD, turn: { id: 'turn-2', status: 'inProgress', items: [] } });
    await notify(tauri, start.spawnId, 'turn/completed', { threadId: THREAD, turn: { id: 'turn-2', status: 'completed', items: [] } });
    await expect(panel.getByText('GPT-6-Luna, medium effort')).toBeVisible();

    // A new chat is back on GPT-6.2-Sol.
    await panel.getByRole('button', { name: 'Start a new chat' }).click();
    await tauri.waitForCall('abs_codex_stop');
    await expect(panel.getByText('GPT-6.2-Sol, max effort')).toBeVisible();
    await panel.getByLabel('Message the agent').fill('Make it light');
    await panel.getByRole('button', { name: 'Send' }).click();
    await expect.poll(async () => (await turns(tauri)).length).toBe(3);
    expect((await turns(tauri))[2].model).toBe('gpt-6.2-sol');
    expect(((await tauri.callsTo('abs_codex_start'))[1].args.args as { model?: string }).model).toBe('gpt-6.2-sol');

    expect(await tauri.unhandled()).toEqual([]);
  });
});

test.describe('the Agent panel', () => {
  test('an empty chat switches between Claude Code and Codex', async ({ app, page, tauri, isDesktop }) => {
    test.skip(!isDesktop, 'the agent runs in the desktop app');
    await app.startBlankProject();
    await app.chooseFromMenu(page.getByTitle('Panel and display options'), 'Chat with Codex');
    const panel = app.activeDockPanel;
    const picker = panel.getByRole('radiogroup', { name: 'Agent' });
    await expect(picker.getByRole('radio', { name: 'Codex' })).toHaveAttribute('aria-checked', 'true');
    // The mock has no Codex, so the chat says how to get it.
    await tauri.waitForCall('abs_codex_detect');
    await expect(panel.getByText('Codex is not installed')).toBeVisible();
    await expect(panel.getByRole('button', { name: ADD_FOLDER })).toHaveCount(0);

    await picker.getByRole('radio', { name: 'Claude Code' }).click();
    await expect(picker.getByRole('radio', { name: 'Claude Code' })).toHaveAttribute('aria-checked', 'true');
    await expect(panel.getByText('Claude Code is not installed')).toBeVisible();
    await expect(panel.getByRole('button', { name: ADD_FOLDER })).toBeVisible();

    await picker.getByRole('radio', { name: 'Codex' }).click();
    await expect(panel.getByRole('button', { name: ADD_FOLDER })).toHaveCount(0);
    expect(await tauri.callsTo('abs_codex_start')).toHaveLength(0);
    expect(await tauri.unhandled()).toEqual([]);
  });
});

test.describe('switching agents from the dock menu', () => {
  test.use({
    tauriConfig: {
      responses: {
        abs_codex_detect: CODEX_READY,
        abs_claude_detect: { found: true, loggedIn: true, authMethod: 'claude.ai', subscriptionType: 'max' },
      },
    },
  });

  for (const agent of ['Codex', 'Claude Code'] as const) {
    test(`a ${agent} chat goes to Past chats when the menu opens one with the other agent`, async ({
      app,
      page,
      tauri,
      isDesktop,
    }) => {
      test.skip(!isDesktop, 'the agent runs in the desktop app');
      await app.startBlankProject();
      const toolbarMenu = page.getByTitle('Panel and display options');
      await app.chooseFromMenu(toolbarMenu, `Chat with ${agent}`);
      const panel = app.activeDockPanel;
      const text = `Keep this ${agent} conversation`;
      await panel.getByLabel('Message the agent').fill(text);
      await panel.getByRole('button', { name: 'Send', exact: true }).click();
      const prefix = agent === 'Codex' ? 'abs_codex' : 'abs_claude';
      await tauri.waitForCall(`${prefix}_send`);

      // The same agent again keeps the chat on screen and its process running.
      await app.chooseFromMenu(toolbarMenu, `Chat with ${agent}`);
      await expect(panel.getByText(text, { exact: true })).toBeVisible();
      expect(await tauri.callsTo(`${prefix}_stop`)).toHaveLength(0);

      // The other agent gets a new chat; the old one ends and waits in Past chats.
      const other = agent === 'Codex' ? 'Claude Code' : 'Codex';
      await app.chooseFromMenu(toolbarMenu, `Chat with ${other}`);
      await expect(panel.getByRole('radio', { name: other, exact: true })).toHaveAttribute('aria-checked', 'true');
      await expect(panel.getByText(text, { exact: true })).toHaveCount(0);
      await tauri.waitForCall(`${prefix}_stop`);
      expect(await tauri.callsTo(`${prefix}_stop`)).toHaveLength(1);
      expect(await tauri.callsTo(`${prefix}_start`)).toHaveLength(1);
      await panel.getByRole('button', { name: 'Past chats' }).click();
      await expect(panel.getByRole('button', { name: new RegExp(text) })).toBeVisible();
      expect(await tauri.unhandled()).toEqual([]);
    });
  }
});
