// One agent tool call, as the writes it makes see it. The watchdog in
// desktopMcpServer.ts answers a call that runs past its time, and from then on
// the call may not change anything: a tool checks `check()` before a write it
// makes after a wait of its own, and writes to the database through
// `writeForCall`, which calls off a write still waiting for the database. A
// write the database is already running when the time runs out is let finish,
// and the watchdog answers after it, so what it says stays true.

import type Dexie from 'dexie';
import type { Table, Transaction } from 'dexie';

/** Thrown by a write of a call the watchdog has answered for. */
export class McpCallStopped extends Error {
  constructor() {
    super('This call ran out of time and was stopped, so it changed nothing more.');
    this.name = 'McpCallStopped';
  }
}

export interface McpCall {
  /** Whether the watchdog has answered for this call. */
  readonly stopped: boolean;
  /**
   * When a library or template picture the call puts on an element has to be
   * here by (Date.now() time), counted from when the call arrived, however
   * many pictures it waits for (assetStore.ts webPictureProblem).
   */
  readonly pictureDeadline: number;
  /** Throws McpCallStopped once the watchdog has answered for this call. */
  check(): void;
  /** Runs `listener` if the watchdog answers for this call. Returns a function that stops listening. */
  onStop(listener: () => void): () => void;
  /**
   * Marks a write as under way: the watchdog waits for it to end before it
   * answers. Throws McpCallStopped if it already answered. Call the returned
   * function once the write has ended.
   */
  writing(): () => void;
}

/** A call the line runs; the watchdog stops it with `stop`. */
export interface RunningMcpCall extends McpCall {
  /**
   * Stops the call: waits for writes under way to end (for at most
   * `maxWaitMs`), then refuses every write after, and calls off the ones
   * still waiting for the database.
   */
  stop(maxWaitMs?: number): Promise<void>;
}

export function createMcpCall(pictureDeadline: number): RunningMcpCall {
  let stopped = false;
  let writes = 0;
  let idle: (() => void) | null = null;
  const listeners = new Set<() => void>();
  const call: RunningMcpCall = {
    get stopped() {
      return stopped;
    },
    pictureDeadline,
    check() {
      if (stopped) throw new McpCallStopped();
    },
    onStop(listener) {
      if (stopped) {
        listener();
        return () => undefined;
      }
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    writing() {
      call.check();
      writes++;
      let ended = false;
      return () => {
        if (ended) return;
        ended = true;
        writes--;
        if (writes === 0) idle?.();
      };
    },
    async stop(maxWaitMs = 2_000) {
      if (stopped) return;
      if (writes > 0) {
        let timer: ReturnType<typeof setTimeout> | undefined;
        await Promise.race([
          new Promise<void>((done) => (idle = done)),
          new Promise<void>((done) => (timer = setTimeout(done, maxWaitMs))),
        ]);
        clearTimeout(timer);
        idle = null;
      }
      stopped = true;
      for (const listener of [...listeners]) {
        try {
          listener();
        } catch (error) {
          console.error('Stopping an agent call', error);
        }
      }
      listeners.clear();
    },
  };
  return call;
}

/**
 * Writes to `tables` of `database` for `call`, in one transaction: refused
 * once the call is stopped, called off if it stops while the transaction waits
 * behind another, and let finish once the database runs it. `write` may only
 * use those tables, and only the database: anything else awaited ends the
 * transaction early. Without a call (the editor's own buttons), `write` runs
 * as it is.
 */
export async function writeForCall<T>(
  call: McpCall | null | undefined,
  database: Dexie,
  tables: Table[],
  write: () => Promise<T>
): Promise<T> {
  if (!call) return write();
  call.check();
  const hooks: { callOff?: () => void; ended?: () => void } = {};
  const stopListening = call.onStop(() => hooks.callOff?.());
  try {
    return await database.transaction('rw', tables, async (transaction: Transaction) => {
      hooks.callOff = () => {
        try {
          transaction.abort();
        } catch {
          // It has already finished.
        }
      };
      // A read is answered only once the database runs this transaction, which
      // waits for any other writing these tables to end.
      await tables[0].limit(1).primaryKeys();
      hooks.ended = call.writing();
      return write();
    });
  } finally {
    hooks.ended?.();
    stopListening();
  }
}
