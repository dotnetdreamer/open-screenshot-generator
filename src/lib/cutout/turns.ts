// Turns at the background remover, one cut at a time, first come first
// served: the library's waiting pictures, an agent's remove_background and the
// Properties panel's button share one worker, and their steps mustn't mix.
//
// A cut that waits on something slow that isn't the worker, the model's
// download, steps out of line meanwhile and takes its turn again when that's
// done, in its place: before the cuts that came after it. An agent's call
// never waits for a download, and it had stayed pending behind a photo the
// panel was waiting to cut until the user chose Stop. Cuts that come back
// together go in the order they came: put back at the front one by one, five
// waiting on one download had come back last first.

export interface Turn {
  /** Waits for `slow` out of line, then for the turn again. */
  stepOut: <T>(slow: Promise<T>) => Promise<T>;
}

/** A line of turns: `inTurn(job)` runs `job` once every job before it is done or out of line. */
export function lineOfTurns(): <T>(job: (turn: Turn) => Promise<T>) => Promise<T> {
  let busy = false;
  let tickets = 0;
  /** The jobs waiting for the turn, by when they first came. */
  const waiting: Array<{ ticket: number; go: () => void }> = [];
  const enter = (ticket: number): Promise<void> => {
    if (!busy) {
      busy = true;
      return Promise.resolve();
    }
    return new Promise((go) => {
      const later = waiting.findIndex((other) => other.ticket > ticket);
      waiting.splice(later === -1 ? waiting.length : later, 0, { ticket, go });
    });
  };
  const leave = () => {
    const next = waiting.shift();
    if (next) next.go();
    else busy = false;
  };
  return async (job) => {
    const ticket = tickets++;
    await enter(ticket);
    let inLine = true;
    let finished = false;
    const turn: Turn = {
      stepOut: async (slow) => {
        if (!inLine) return slow;
        inLine = false;
        leave();
        try {
          return await slow;
        } finally {
          await enter(ticket);
          // A job that ended without waiting for this gives the turn straight back.
          if (finished) leave();
          else inLine = true;
        }
      },
    };
    try {
      return await job(turn);
    } finally {
      finished = true;
      if (inLine) leave();
    }
  };
}
