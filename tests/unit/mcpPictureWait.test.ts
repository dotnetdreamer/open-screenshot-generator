// An agent's call that puts a library or template picture on an element waits
// for it to download (validateAssetProps), but never past the call's own time:
// eight seconds from when it arrived, however many pictures it waits for, then
// it says a picture is still downloading and changes nothing. And once the
// watchdog has answered for a call, nothing the call does afterwards reaches
// the design (untilAbandoned in desktopMcpServer.ts, src/lib/mcp/call.ts), so
// the picture arriving late, a write the call was waiting to make, or a retry,
// can't change anything, or do it twice.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runMcpRequest, type McpDesignApi } from '@/lib/mcp/desktopMcpServer';
import type { McpCall } from '@/lib/mcp/call';

/** An api that says yes to everything and records what it was asked, with `own` methods of its own. */
function fakeApi(own: Partial<Record<keyof McpDesignApi, (...args: any[]) => unknown>> = {}): { api: McpDesignApi; calls: string[] } {
  const calls: string[] = [];
  const api = new Proxy({} as McpDesignApi, {
    get: (_target, key) => (...args: unknown[]) => {
      calls.push(String(key));
      const method = own[key as keyof McpDesignApi];
      if (method) return method(...args);
      if (key === 'addElements') return { ids: ['el_a', 'el_b'] };
      return key === 'addElement' ? { id: 'el_added' } : true;
    },
  });
  return { api, calls };
}

/** Stands in for the page's Image: a picture decodes when the test lets it. */
class HeldImage {
  static held: Array<() => void> = [];
  static loads = false;
  crossOrigin = '';
  src = '';
  naturalWidth = 10;
  naturalHeight = 10;
  decode(): Promise<void> {
    if (HeldImage.loads) return Promise.resolve();
    return new Promise((resolve) => HeldImage.held.push(resolve));
  }
}

let nextId = 1;
const call = (name: string, args: Record<string, unknown>) => ({ jsonrpc: '2.0', id: nextId++, method: 'tools/call', params: { name, arguments: args } });
type Answer = { error?: { code: number }; result?: { isError?: boolean; content?: Array<{ text?: string }> } };
const textOf = (answer: unknown) => (answer as Answer).result?.content?.[0]?.text ?? '';
const ADD = { libraryId: 'image:touch-as451105828' };

/** Lets every queued promise step run, timers aside. */
async function flush(rounds = 20) {
  for (let i = 0; i < rounds; i++) await new Promise((done) => setImmediate(done));
}

function withHeldImages(t: { after: (fn: () => void) => void }) {
  const scope = globalThis as { Image?: unknown };
  const saved = scope.Image;
  scope.Image = HeldImage;
  HeldImage.held = [];
  HeldImage.loads = false;
  t.after(() => {
    scope.Image = saved;
  });
}

test('a picture still downloading at the deadline is reported as such, and nothing is added, then or later', async (t) => {
  withHeldImages(t);
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const { api, calls } = fakeApi();
  let settled: unknown = null;
  void runMcpRequest(call('add_element', ADD), api).then((answer) => {
    settled = answer;
  });
  await flush();
  t.mock.timers.tick(8_000);
  await flush();
  assert.ok(settled, 'the call answered at its picture deadline, before the watchdog');
  assert.match(textOf(settled), /still downloading/);
  assert.ok(!calls.includes('addElement'));

  // The picture arrives after the answer: still nothing is added.
  HeldImage.held.forEach((done) => done());
  await flush();
  assert.ok(!calls.includes('addElement'));

  // Sent again with the picture here, it's added once.
  HeldImage.loads = true;
  const again = await runMcpRequest(call('add_element', ADD), api);
  assert.match(textOf(again), /el_added/);
  assert.equal(calls.filter((name) => name === 'addElement').length, 1);
});

test('a call that waited in line gets what is left of its eight seconds, and adds nothing when its picture comes later', async (t) => {
  withHeldImages(t);
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const { api, calls } = fakeApi();
  // Six of its ten seconds were spent waiting in line: two are left for the
  // picture, and the call answers then, before the watchdog would.
  let settled: unknown = null;
  void runMcpRequest(call('add_element', ADD), api, undefined, { receivedAt: Date.now() - 6_000 }).then((answer) => {
    settled = answer;
  });
  await flush();
  t.mock.timers.tick(1_999);
  await flush();
  assert.equal(settled, null);
  t.mock.timers.tick(1);
  await flush();
  assert.match(textOf(settled), /still downloading/, 'answered eight seconds after the call arrived');

  HeldImage.held.forEach((done) => done());
  await flush();
  assert.ok(!calls.includes('addElement'), 'the picture arriving late added nothing');
});

test('pictures in one call share its eight seconds: a second picture gets what the first left', async (t) => {
  withHeldImages(t);
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const { api, calls } = fakeApi();
  let settled: unknown = null;
  const elements = [ADD, { libraryId: 'image:touch-as453449839' }];
  void runMcpRequest(call('add_elements', { elements }), api).then((answer) => {
    settled = answer;
  });
  await flush();
  // The first picture comes three seconds in; the second never does.
  t.mock.timers.tick(3_000);
  HeldImage.held[0]();
  await flush();
  t.mock.timers.tick(5_000);
  await flush();
  assert.ok(settled, 'answered eight seconds after the call arrived, not eight after the first picture came');
  assert.match(textOf(settled), /touch-as453449839\.png" is still downloading/);
  assert.ok(!calls.includes('addElements'));
});

test('a write a running call was waiting to make is refused once the watchdog has answered', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  let release = () => {};
  const held = new Promise<void>((done) => {
    release = done;
  });
  const written: string[] = [];
  // As the layout's rename does: it waits for the database, then checks its call.
  const { api } = fakeApi({
    renameProject: async (name: string, running?: McpCall) => {
      await held;
      running?.check();
      written.push(name);
      return { projectId: 'p1', name };
    },
  });
  let settled: unknown = null;
  void runMcpRequest(call('rename_project', { name: 'Too late' }), api).then((answer) => {
    settled = answer;
  });
  await flush();
  t.mock.timers.tick(10_000);
  await flush();
  assert.equal((settled as Answer)?.error?.code, -32001, 'the watchdog answered');
  release();
  await flush();
  assert.deepEqual(written, [], 'nothing was written after the answer');
});

test('a write the database is already running when the time runs out finishes first, and the call answers for itself', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  let release = () => {};
  const held = new Promise<void>((done) => {
    release = done;
  });
  const written: string[] = [];
  const { api } = fakeApi({
    renameProject: async (name: string, running?: McpCall) => {
      const ended = running!.writing();
      await held;
      written.push(name);
      ended();
      return { projectId: 'p1', name };
    },
  });
  let settled: unknown = null;
  void runMcpRequest(call('rename_project', { name: 'In time' }), api).then((answer) => {
    settled = answer;
  });
  await flush();
  t.mock.timers.tick(10_000);
  await flush();
  assert.equal(settled, null, 'the watchdog waits for the write');
  release();
  await flush();
  assert.deepEqual(written, ['In time']);
  assert.match(textOf(settled), /In time/, 'and the answer says what happened');
});
