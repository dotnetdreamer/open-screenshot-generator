// Where the matching model's files are kept: an IndexedDB database of its own,
// in 8 MB pieces, checked against their SHA-256 as they arrive.
//
// This follows the background remover's store (cutout/modelStore.ts) on
// purpose, in a separate database so neither feature can touch the other's
// files. Pieces rather than one value per file because of memory: the Mac
// app's web view was killed at about 500 MB once (issue #19), and a 174 MB
// download held whole, copied into a Blob for storage and copied again for
// the runtime is most of that. Pieces are ArrayBuffers, never Blobs, because
// Playwright's WebKit cannot store a Blob in IndexedDB (tests/e2e/README.md).
//
// Raw IndexedDB rather than Dexie: the worker reads and writes it, and its
// bundle stays small.

import { Sha256 } from '@/lib/cutout/sha256';
import type { SemanticModelFile } from './semanticModel';

const DB_NAME = 'OpenScreenshotGeneratorTemplateMatching';
const DB_VERSION = 1;
export const PIECE_BYTES = 8 * 1024 * 1024;

interface FileRow {
  path: string;
  bytes: number;
  sha256: string;
  /** Pieces written so far, in order. */
  pieces: number;
  complete: boolean;
  savedAt: number;
}

interface PieceRow {
  key: string;
  data: ArrayBuffer;
}

const pieceKey = (path: string, index: number) => `${path}:${String(index).padStart(5, '0')}`;

function request<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('IndexedDB refused the request'));
  });
}

function done(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('IndexedDB refused the change'));
    tx.onabort = () => reject(tx.error ?? new Error('IndexedDB dropped the change'));
  });
}

let opening: Promise<IDBDatabase> | null = null;

/** A newer page asking for a newer schema: let go rather than block it. */
function letGoForNewer(db: IDBDatabase): IDBDatabase {
  db.onversionchange = () => {
    db.close();
    opening = null;
  };
  return db;
}

function openDb(): Promise<IDBDatabase> {
  if (opening) return opening;
  opening = new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('files')) db.createObjectStore('files', { keyPath: 'path' });
      if (!db.objectStoreNames.contains('pieces')) db.createObjectStore('pieces', { keyPath: 'key' });
    };
    req.onsuccess = () => resolve(letGoForNewer(req.result));
    req.onerror = () => {
      opening = null;
      reject(req.error ?? new Error('This browser has no IndexedDB, so the model cannot be kept'));
    };
  });
  return opening;
}

/**
 * The database if it is already there, or null, and never created: what a
 * look at the files uses (storedState, storedBytes). Opening the database
 * creates it, so a look with openDb left an empty one behind on every device
 * that never downloaded the model, such as Settings opened in a browser that
 * can't run it.
 */
function existingDb(): Promise<IDBDatabase | null> {
  if (opening) return opening.catch(() => null);
  return new Promise((resolve) => {
    let req: IDBOpenDBRequest;
    try {
      req = indexedDB.open(DB_NAME);
    } catch {
      resolve(null);
      return;
    }
    // Asked with no version, it upgrades only a database that isn't there.
    // Ending that upgrade creates nothing, and the request fails.
    req.onupgradeneeded = () => req.transaction?.abort();
    req.onsuccess = () => {
      const db = req.result;
      if (opening || db.version !== DB_VERSION || !db.objectStoreNames.contains('files')) {
        db.close();
        resolve(opening ? opening.catch(() => null) : null);
        return;
      }
      opening = Promise.resolve(letGoForNewer(db));
      resolve(db);
    };
    req.onerror = () => resolve(null);
  });
}

async function readRow(path: string): Promise<FileRow | undefined> {
  const db = await openDb();
  return request(db.transaction('files').objectStore('files').get(path) as IDBRequest<FileRow | undefined>);
}

async function writeRow(row: FileRow): Promise<void> {
  const db = await openDb();
  const tx = db.transaction('files', 'readwrite');
  tx.objectStore('files').put(row);
  await done(tx);
}

async function writePiece(path: string, index: number, data: ArrayBuffer, row: FileRow): Promise<void> {
  const db = await openDb();
  // The piece and the count in one transaction, so a crash between them
  // cannot leave a count that names a piece that is not there.
  const tx = db.transaction(['pieces', 'files'], 'readwrite');
  tx.objectStore('pieces').put({ key: pieceKey(path, index), data } satisfies PieceRow);
  tx.objectStore('files').put(row);
  await done(tx);
}

async function readPiece(path: string, index: number): Promise<ArrayBuffer | null> {
  const db = await openDb();
  const row = await request(db.transaction('pieces').objectStore('pieces').get(pieceKey(path, index)) as IDBRequest<PieceRow | undefined>);
  return row?.data ?? null;
}

async function deleteFile(path: string): Promise<void> {
  const db = await openDb();
  const tx = db.transaction(['pieces', 'files'], 'readwrite');
  tx.objectStore('pieces').delete(IDBKeyRange.bound(`${path}:`, `${path}:￿`));
  tx.objectStore('files').delete(path);
  await done(tx);
}

function matches(row: FileRow | undefined, spec: SemanticModelFile): boolean {
  return !!row?.complete && row.sha256 === spec.sha256 && row.bytes === spec.bytes;
}

export interface StoredState {
  /** Every file is here and passed its check. */
  complete: boolean;
  /** Bytes already here, whole files and finished pieces, for the progress bar. */
  received: number;
  total: number;
}

/** What of `files` is on this device. Never throws, and creates nothing: no database reads as nothing stored. */
export async function storedState(files: SemanticModelFile[]): Promise<StoredState> {
  const total = files.reduce((sum, f) => sum + f.bytes, 0);
  try {
    const db = await existingDb();
    if (!db) return { complete: false, received: 0, total };
    let received = 0;
    let complete = true;
    for (const spec of files) {
      const row = await request(db.transaction('files').objectStore('files').get(spec.path) as IDBRequest<FileRow | undefined>);
      if (matches(row, spec)) {
        received += spec.bytes;
      } else {
        complete = false;
        if (row && row.sha256 === spec.sha256) received += Math.min(spec.bytes, row.pieces * PIECE_BYTES);
      }
    }
    return { complete, received, total };
  } catch {
    return { complete: false, received: 0, total };
  }
}

/** Everything this feature keeps, in bytes, finished or not. Creates nothing. */
export async function storedBytes(): Promise<number> {
  try {
    const db = await existingDb();
    if (!db) return 0;
    const rows = await request(db.transaction('files').objectStore('files').getAll() as IDBRequest<FileRow[]>);
    return rows.reduce((sum, row) => sum + (row.complete ? row.bytes : Math.min(row.bytes, row.pieces * PIECE_BYTES)), 0);
  } catch {
    return 0;
  }
}

/** Removes every file this feature downloaded, finished or not. Nothing else. */
export async function deleteAllFiles(): Promise<void> {
  const db = await openDb();
  const tx = db.transaction(['pieces', 'files'], 'readwrite');
  tx.objectStore('pieces').clear();
  tx.objectStore('files').clear();
  await done(tx);
}

/** A file the browser cleared, a piece that went missing or one that changed: download it again. */
export class MissingFileError extends Error {
  constructor(readonly path: string) {
    super('Part of the model is missing from this device. Download it again');
    this.name = 'MissingFileError';
  }
}

/** The SHA-256 of `bytes` in hex: the browser's own when it has one, otherwise the app's. */
async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const subtle = (globalThis as { crypto?: Crypto }).crypto?.subtle;
  if (subtle) {
    try {
      const digest = new Uint8Array(await subtle.digest('SHA-256', bytes));
      return Array.from(digest, (byte) => byte.toString(16).padStart(2, '0')).join('');
    } catch {
      // Not allowed here (an insecure page): the app's own below.
    }
  }
  return new Sha256().update(bytes).hex();
}

/** Forgets a file that cannot be used, so the next download replaces it, and says so. */
async function forget(path: string): Promise<never> {
  await deleteFile(path).catch(() => undefined);
  throw new MissingFileError(path);
}

/**
 * One stored file in one buffer, read from its pieces and checked against its
 * SHA-256 again. A piece can change on the device without changing its
 * length, and a model built from a changed file gives wrong answers or none.
 */
export async function readStoredFile(spec: SemanticModelFile): Promise<Uint8Array> {
  const row = await readRow(spec.path);
  if (!matches(row, spec)) throw new MissingFileError(spec.path);
  const out = new Uint8Array(spec.bytes);
  let offset = 0;
  for (let index = 0; index < row!.pieces; index++) {
    const piece = await readPiece(spec.path, index);
    if (!piece || offset + piece.byteLength > spec.bytes) return forget(spec.path);
    out.set(new Uint8Array(piece), offset);
    offset += piece.byteLength;
  }
  if (offset !== spec.bytes || (await sha256Hex(out)) !== spec.sha256) return forget(spec.path);
  return out;
}

export interface DownloadProgress {
  received: number;
  total: number;
}

export class DownloadStoppedError extends Error {
  constructor() {
    super('The download was paused');
    this.name = 'DownloadStoppedError';
  }
}

export class NoRoomError extends Error {
  constructor() {
    super("There isn't enough free space on this device for the model");
    this.name = 'NoRoomError';
  }
}

class ChecksumError extends Error {
  constructor() {
    super('The download came through damaged. Try again');
    this.name = 'ChecksumError';
  }
}

function isQuotaError(error: unknown): boolean {
  const name = (error as { name?: string } | null)?.name ?? '';
  return name === 'QuotaExceededError' || /quota/i.test(String((error as Error | null)?.message ?? ''));
}

/**
 * Holds a download still without ending it: while `held()` is true no more of
 * the file is read, so the transfer stops once the browser's buffer is full,
 * and it carries on from there when `released()` resolves.
 */
export interface DownloadGate {
  held(): boolean;
  released(): Promise<void>;
}

export interface DownloadOptions {
  /** Where each file comes from, tried in order. */
  urlsFor: (spec: SemanticModelFile) => string[];
  onProgress?: (progress: DownloadProgress) => void;
  signal?: AbortSignal;
  gate?: DownloadGate;
  /** How long a hold keeps the connection, KEEP_HELD_MS unless a test says otherwise. */
  keepHeldMs?: number;
  fetchImpl?: typeof fetch;
}

/**
 * How long a held download keeps its connection. A server closes one that
 * sends nothing for long, so past this the download lets it go and asks for
 * the rest from its last whole piece once released.
 */
export const KEEP_HELD_MS = 20_000;

/** A held download let its connection go: not a failure, and not an attempt. */
class LetGoError extends Error {
  constructor() {
    super('The download let its connection go while it was held');
    this.name = 'LetGoError';
  }
}

/** Waits while the gate holds: 'kept' once released, 'let-go' after `limit` ms. A stop throws. */
function holdStill(options: DownloadOptions, limit: number): Promise<'kept' | 'let-go'> {
  const { gate, signal } = options;
  if (signal?.aborted) return Promise.reject(new DownloadStoppedError());
  if (!gate?.held()) return Promise.resolve('kept');
  return new Promise((resolve, reject) => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    const end = () => {
      if (timer !== null) clearTimeout(timer);
      signal?.removeEventListener('abort', stopped);
    };
    const stopped = () => {
      end();
      reject(new DownloadStoppedError());
    };
    signal?.addEventListener('abort', stopped, { once: true });
    if (Number.isFinite(limit)) {
      timer = setTimeout(() => {
        end();
        resolve('let-go');
      }, limit);
    }
    void gate.released().then(() => {
      end();
      resolve('kept');
    });
  });
}

/**
 * Downloads `files` into this database one at a time. A file cut off part way
 * carries on from its last whole piece when the server answers a range
 * request, and starts over when it does not. Each file gets two attempts per
 * address; a stop (`signal`) ends the download at once and keeps the pieces,
 * and a hold (`gate`) pauses it, which costs no attempt.
 */
export async function downloadFiles(files: SemanticModelFile[], options: DownloadOptions): Promise<void> {
  const doFetch = options.fetchImpl ?? fetch;
  const total = files.reduce((sum, f) => sum + f.bytes, 0);
  // Files already here count from the start, wherever they are in the list,
  // so fetching one file again does not show the bar going backwards.
  let before = 0;
  for (const spec of files) if (matches(await readRow(spec.path), spec)) before += spec.bytes;
  options.onProgress?.({ received: before, total });
  for (const spec of files) {
    await holdStill(options, Infinity);
    let row = await readRow(spec.path);
    if (matches(row, spec)) continue;
    if (row && (row.complete || row.sha256 !== spec.sha256 || row.bytes !== spec.bytes)) {
      await deleteFile(spec.path);
      row = undefined;
    }
    let lastError: unknown = null;
    let stored = false;
    for (const url of options.urlsFor(spec)) {
      for (let attempt = 0; attempt < 2 && !stored; attempt++) {
        await holdStill(options, Infinity);
        try {
          await downloadFrom(url, spec, row, doFetch, options, (received) =>
            options.onProgress?.({ received: before + received, total })
          );
          stored = true;
        } catch (error) {
          if (error instanceof DownloadStoppedError || options.signal?.aborted) throw new DownloadStoppedError();
          if (error instanceof LetGoError) {
            // Carry on from the last whole piece once released, as the same attempt.
            row = await readRow(spec.path).catch(() => undefined);
            attempt--;
            continue;
          }
          if (isQuotaError(error)) throw new NoRoomError();
          lastError = error;
          row = await readRow(spec.path).catch(() => undefined);
          // A failed check means the pieces are wrong, not short: start over.
          if (error instanceof ChecksumError) {
            await deleteFile(spec.path).catch(() => undefined);
            row = undefined;
          }
        }
      }
      if (stored) break;
    }
    if (!stored) {
      throw lastError instanceof Error ? lastError : new Error("The download didn't work. Check your internet and try again");
    }
    before += spec.bytes;
  }
}

async function downloadFrom(
  url: string,
  spec: SemanticModelFile,
  resumeFrom: FileRow | undefined,
  doFetch: typeof fetch,
  options: DownloadOptions,
  progress: (received: number) => void
): Promise<void> {
  const hash = new Sha256();
  let pieces = 0;
  let received = 0;
  // Pieces already here are hashed again, since the hash cannot be stored.
  if (resumeFrom && resumeFrom.pieces > 0) {
    for (let index = 0; index < resumeFrom.pieces; index++) {
      if (options.signal?.aborted) throw new DownloadStoppedError();
      const piece = await readPiece(spec.path, index);
      if (!piece || piece.byteLength !== PIECE_BYTES) break;
      hash.update(new Uint8Array(piece));
      pieces++;
      received += piece.byteLength;
    }
  }
  const headers: Record<string, string> = {};
  if (received > 0) headers.Range = `bytes=${received}-`;
  let response: Response;
  try {
    // `priority` is a hint the browsers that know it use to put page loads
    // first; the others ignore it.
    response = await doFetch(url, { signal: options.signal, cache: 'no-store', headers, priority: 'low' } as RequestInit);
  } catch (error) {
    if (options.signal?.aborted) throw new DownloadStoppedError();
    if (received > 0) {
      // A range request the browser or the server would not make: start over.
      await deleteFile(spec.path);
      return downloadFrom(url, spec, undefined, doFetch, options, progress);
    }
    throw error;
  }
  if (received > 0 && response.status !== 206) {
    response.body?.cancel().catch(() => undefined);
    await deleteFile(spec.path);
    return downloadFrom(url, spec, undefined, doFetch, options, progress);
  }
  if (!response.ok || !response.body) {
    response.body?.cancel().catch(() => undefined);
    throw new Error("The download didn't work. Try again later");
  }
  const row: FileRow = { path: spec.path, bytes: spec.bytes, sha256: spec.sha256, pieces, complete: false, savedAt: Date.now() };
  if (pieces === 0) await writeRow(row);
  const reader = response.body.getReader();
  // Every piece but the last is exactly PIECE_BYTES: a resume counts on it.
  let buffer = new Uint8Array(PIECE_BYTES);
  let filled = 0;
  progress(received);
  const flush = async () => {
    if (filled === 0) return;
    const piece = buffer.slice(0, filled).buffer;
    hash.update(new Uint8Array(piece));
    row.pieces += 1;
    await writePiece(spec.path, row.pieces - 1, piece, row);
    filled = 0;
  };
  try {
    for (;;) {
      // Held: read nothing more. The browser's buffer fills and the transfer
      // stops there, until released or held so long that the server would
      // drop the connection anyway.
      if ((await holdStill(options, options.keepHeldMs ?? KEEP_HELD_MS)) === 'let-go') throw new LetGoError();
      const { done: finished, value } = await reader.read();
      if (finished) break;
      if (options.signal?.aborted) throw new DownloadStoppedError();
      let offset = 0;
      while (offset < value.length) {
        const take = Math.min(PIECE_BYTES - filled, value.length - offset);
        buffer.set(value.subarray(offset, offset + take), filled);
        filled += take;
        offset += take;
        if (filled === PIECE_BYTES) await flush();
      }
      received += value.length;
      if (received > spec.bytes) throw new ChecksumError();
      progress(received);
    }
    await flush();
  } catch (error) {
    reader.cancel().catch(() => undefined);
    throw error;
  }
  if (received !== spec.bytes || hash.hex() !== spec.sha256) throw new ChecksumError();
  await writeRow({ ...row, complete: true, savedAt: Date.now() });
}
