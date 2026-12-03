// Messages between the page (semanticMatching.ts) and the matching worker.

import type { SemanticModelFile } from '../semanticModel';
import type { StoredState } from '../semanticStore';

export type WorkerRequest =
  | { id: number; type: 'state'; files: SemanticModelFile[] }
  /** `mirror` puts another address in front of Hugging Face (tests, a mirror); the hash still decides. */
  | { id: number; type: 'download'; files: SemanticModelFile[]; mirror?: string | null }
  | { id: number; type: 'stop'; target: number }
  /** Holds a running download still (`held`), or lets it carry on, without ending it. */
  | { id: number; type: 'hold'; target: number; held: boolean }
  | { id: number; type: 'remove' }
  | { id: number; type: 'load' }
  | { id: number; type: 'texts'; texts: string[]; dims: number }
  | { id: number; type: 'image'; src: string; softTokens: number; dims: number }
  | { id: number; type: 'dispose' };

export interface LoadDone {
  ms: number;
}

export type FailureCode = 'stopped' | 'no-room' | 'missing' | 'no-gpu';

export type WorkerResponse =
  | { id: number; type: 'progress'; received: number; total: number; elsewhere?: boolean }
  | { id: number; type: 'done'; result: unknown }
  | { id: number; type: 'failed'; error: string; code?: FailureCode };

/**
 * What a failure in the worker means for the page, read off the error's
 * name. Never `instanceof`: the runtime is a bundle of its own with its own
 * copy of the store, so a file it found missing throws a MissingFileError
 * class the worker's bundle has never seen, and the page then took a file to
 * download again for a model that could not read.
 */
export function failureCode(error: unknown): FailureCode | undefined {
  switch ((error as { name?: unknown } | null)?.name) {
    case 'DownloadStoppedError':
      return 'stopped';
    case 'NoRoomError':
      return 'no-room';
    case 'MissingFileError':
      return 'missing';
    case 'NoGpuError':
      return 'no-gpu';
    default:
      return undefined;
  }
}

export type { StoredState };
