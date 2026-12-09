// An AI answer that comes back after Stop is dropped (the eleventh audit). The
// AI panel's provider can finish an answer the user stopped: here the stand-in
// provider answers whatever the Stop does, as one that has already sent its
// answer does. Before, that answer was handed back, and Growth kept a review
// summary written from it.

import { aiCalls, answers, callsTo, resetDesktop, storage, useAiPanel, wait } from './helpers/translationDesktop';
import assert from 'node:assert/strict';
import test from 'node:test';
import { runViaEmbeddedWebview } from '@/lib/ai/webSessionDesktop';
import { runAssistantTurn, summarizeReviews } from '@/lib/growth/ai';
import { writeReviewSummary, type SummaryReview } from '@/lib/growth/reviewSummary';

const SUMMARY = {
  headline: 'People like the board and want online play',
  liked: [{ theme: 'The board', detail: 'People like how the board looks.', reviews: ['r1', 'r2'] }],
  disliked: [],
  requests: [{ theme: 'Online play', detail: 'People ask to play friends online.', reviews: ['r3'] }],
  ideas: ['A board you will love'],
};

const REVIEWS: SummaryReview[] = [1, 2, 3].map((n) => ({
  id: `review-${n}`,
  rating: 5,
  title: `Review ${n}`,
  body: n === 3 ? 'Please add online play with friends' : 'The board looks great',
  place: 'US',
  date: '2026-12-01',
}));

// Growth's settings listen for changes made in another window.
Object.assign(globalThis, { addEventListener: () => {}, removeEventListener: () => {} });

// The panel's provider, answering with a summary after a moment whatever the
// signal says.
const standIn = globalThis.fetch;
globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
  const url = new URL(input instanceof Request ? input.url : String(input));
  if (!url.pathname.endsWith('/chat/completions')) return standIn(input, init);
  aiCalls.count++;
  aiCalls.inFlight++;
  await wait(30);
  aiCalls.inFlight--;
  return Response.json({
    id: 'chatcmpl-test',
    object: 'chat.completion',
    created: 1,
    model: 'test/model',
    choices: [{ index: 0, message: { role: 'assistant', content: JSON.stringify(SUMMARY) }, finish_reason: 'stop' }],
    usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
  });
}) as typeof fetch;

async function until(check: () => boolean, what: string): Promise<void> {
  const limit = Date.now() + 3000;
  while (!check()) {
    if (Date.now() > limit) throw new Error(`Timed out waiting for ${what}`);
    await wait(2);
  }
}

test('an answer the AI finishes after Stop is not handed back', async () => {
  resetDesktop();
  useAiPanel();
  // The answer comes when nobody stops it.
  const answer = await summarizeReviews({ appName: 'Ludo Wala', own: true, lines: ['[r1] Great board'], store: 'appstore' });
  assert.deepEqual(JSON.parse(answer), SUMMARY);

  const stop = new AbortController();
  const asked = summarizeReviews({ appName: 'Ludo Wala', own: true, lines: ['[r1] Great board'], store: 'appstore', signal: stop.signal });
  await until(() => aiCalls.inFlight === 1, 'the prompt');
  stop.abort();
  await assert.rejects(asked, { name: 'AbortError' });
  // The provider did answer: the answer was dropped, not missing.
  await until(() => aiCalls.inFlight === 0, 'the answer');
  assert.equal(aiCalls.count, 2);
});

test('no review summary is written from an answer that came after Stop', async () => {
  resetDesktop();
  useAiPanel();
  const stop = new AbortController();
  const work = writeReviewSummary({
    appId: 'stop-after-answer',
    appName: 'Ludo Wala',
    own: true,
    scope: { place: 'all', days: 90, stars: 'all' },
    reviews: async () => REVIEWS,
    writer: 'Test model',
    store: 'appstore',
    signal: stop.signal,
  });
  await until(() => aiCalls.inFlight === 1, 'the prompt');
  stop.abort();
  // Before, the answer was read and kept as a new summary. This file has no
  // database, so the old code got as far as the save and failed there.
  await assert.rejects(work, { name: 'AbortError' });
});

// --- Stop before the prompt, and while the answer comes (the twelfth audit) ---------

/** What a promise came to within `ms`: done, the error's name, or still waiting. */
function within(work: Promise<unknown>, ms: number): Promise<string> {
  return Promise.race([
    work.then(
      () => 'done',
      (error: Error) => error?.name ?? String(error)
    ),
    new Promise<string>((resolve) => setTimeout(() => resolve('still waiting'), ms)),
  ]);
}

test('a prompt asked for after Stop is not sent', async () => {
  resetDesktop();
  useAiPanel();
  const stop = new AbortController();
  stop.abort();
  // Ask AI asked after a Stop that came while it read the setup page. Before,
  // the prompt went out and its answer was dropped when it came.
  await assert.rejects(runAssistantTurn({ system: 'You set Growth up.', user: 'The page.', signal: stop.signal }), { name: 'AbortError' });
  assert.equal(aiCalls.count, 0, 'the prompt went out after Stop');
});

test("Stop ends a request to the AI while its answer is still coming, and lets go of the answer's body", async () => {
  resetDesktop();
  // An OpenAI-compatible model on this machine, which the desktop app asks
  // through tauri-plugin-http's Rust side, as httpBridge.ts does.
  storage.set(
    'open-screenshot-generator.ai-settings',
    JSON.stringify({ provider: 'compatible', keys: {}, models: { compatible: 'test/model' }, baseUrls: { compatible: 'http://127.0.0.1:8099/v1' }, compatibleKeys: {} })
  );
  let reading = false;
  let cutShort: (() => void) | null = null;
  const closed: number[] = [];
  answers['plugin:http|fetch'] = () => 7;
  answers['plugin:http|fetch_send'] = () => ({ status: 200, statusText: 'OK', url: 'http://127.0.0.1:8099/v1/chat/completions', headers: [['content-type', 'application/json']], rid: 8 });
  // The answer's body never comes: the model is still writing it.
  answers['plugin:http|fetch_read_body'] = () =>
    new Promise((_resolve, reject) => {
      reading = true;
      cutShort = () => reject('Request canceled');
    });
  answers['plugin:http|fetch_cancel_body'] = (args) => {
    closed.push(args.rid);
    cutShort?.();
    return null;
  };
  answers['plugin:http|fetch_cancel'] = () => null;
  const stop = new AbortController();
  const asked = summarizeReviews({ appName: 'Ludo Wala', own: true, lines: ['[r1] Great board'], store: 'appstore', signal: stop.signal });
  await until(() => reading, 'the answer to start');
  stop.abort();
  // Before, the plugin's own fetch failed the read with a bare string, which
  // the AI SDK reported as an answer it could not read, not as a Stop.
  assert.equal(await within(asked, 1_000), 'AbortError');
  assert.deepEqual(closed, [8], "the answer's body was not let go of once");
  assert.equal(callsTo('plugin:http|fetch').length, 1);
});

test('the in-app AI window gets no prompt asked for after Stop', async () => {
  resetDesktop();
  (globalThis as unknown as { __TAURI_INTERNALS__: Record<string, unknown> }).__TAURI_INTERNALS__.transformCallback = () => 1;
  answers['plugin:event|listen'] = () => 1;
  answers['plugin:event|unlisten'] = () => null;
  answers.abs_web_start = () => null;
  answers.abs_web_cancel = () => null;
  const stop = new AbortController();
  stop.abort();
  const asked = runViaEmbeddedWebview({ provider: 'chatgpt', prompt: 'Summarize these reviews', images: [] } as unknown as Parameters<typeof runViaEmbeddedWebview>[0], { signal: stop.signal });
  const settled = await within(asked, 300);
  // Before, the Stop listener heard only a Stop still to come, and the prompt
  // went out in the hidden window.
  assert.equal(callsTo('abs_web_start').length, 0, 'the prompt went out after Stop');
  assert.equal(settled, 'BridgeError');
  assert.equal(await asked.catch((error: { code?: string }) => error.code), 'cancelled');
});
