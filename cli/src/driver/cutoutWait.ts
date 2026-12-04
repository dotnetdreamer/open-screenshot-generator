/**
 * remove_background in a one-off command.
 *
 * The tool starts its model's one-time download and answers at once, so that
 * an agent's call isn't held for minutes, and the agent calls again later. A
 * one-off command (`osg call`, `osg edit`) closes its browser when it returns,
 * and the download with it: the next command started it again, every time,
 * and was told to call again every time. So when the tool says its model is
 * downloading (its own words, from agentWords.ts), a one-off command waits
 * for the download here, showing how far it got, and asks again. Any other
 * answer is the answer. A call can start a second download: a GPU that won't
 * load the GPU model, once it's here, has the CPU model downloaded next, and
 * the command had returned that call's "call again" and closed the browser
 * on it. So it waits for each, up to MAX_DOWNLOADS, all in the one time
 * limit. `osg mcp` keeps its browser between calls and doesn't come through
 * here.
 */
import { saysModelDownloading } from '@/lib/cutout/agentWords';

export interface CutoutModelState {
  phase: string;
  received: number;
  total: number;
  error?: string | null;
}

/**
 * The most downloads one call waits for: the GPU model, the CPU model after
 * it, and one more for a model found with a piece gone (engine.ts).
 */
export const MAX_DOWNLOADS = 3;

export interface CutoutWaitOptions {
  /** How long to wait for the downloads, all of them, before giving up with the tool's own answer. */
  limitMs: number;
  /** How often to look. */
  pollMs: number;
  onProgress: (received: number, total: number) => void;
  /** The error for a download that ended without the model, in its own words. */
  failed: (reason: string) => Error;
}

/** Waits out the model's download: 'ready', the reason it ended without the model, or null at `deadline`. */
async function waitedForModel(
  readModel: () => Promise<CutoutModelState | undefined>,
  options: CutoutWaitOptions,
  deadline: number
): Promise<'ready' | { reason: string | null } | null> {
  let shown = -1;
  for (;;) {
    const model = await readModel();
    // Done by the first look too: the download can finish as the answer comes back.
    if (model?.phase === 'ready') return 'ready';
    if (model?.phase !== 'downloading') return { reason: model?.error ?? null };
    if (Date.now() > deadline) return null;
    if (model.received !== shown) {
      options.onProgress(model.received, model.total);
      shown = model.received;
    }
    await new Promise((done) => setTimeout(done, options.pollMs));
  }
}

/** `call`, and each time it answers that the model is downloading, the download waited out and `call` again. */
export async function callWaitingForModel<T>(
  call: () => Promise<T>,
  readModel: () => Promise<CutoutModelState | undefined>,
  options: CutoutWaitOptions
): Promise<T> {
  const deadline = Date.now() + options.limitMs;
  for (let downloads = 0; ; downloads++) {
    try {
      return await call();
    } catch (error) {
      if (!saysModelDownloading(error instanceof Error ? error.message : String(error))) throw error;
      if (downloads >= MAX_DOWNLOADS) throw error;
      const waited = await waitedForModel(readModel, options, deadline);
      if (waited === 'ready') continue;
      if (waited?.reason) throw options.failed(waited.reason);
      throw error;
    }
  }
}
