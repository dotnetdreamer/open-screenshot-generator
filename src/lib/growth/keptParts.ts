// Some report files are written only once every file of their batch is read:
// a month of Google Play visits (two files), the two newest months of Google
// Play ratings, and the parts of one App Analytics file. Each file's reading
// is kept here as soon as it is read, until its batch is written, so a refresh
// stopped partway doesn't download those files again. Before, the next refresh
// downloaded every file of the batch again (the twelfth audit found it in the
// Google Play ratings).
//
// A reading is kept under its file and the file's version (Google Play's
// update time, or the import's version for an App Analytics part, which never
// changes), so a file that changed is read again. A batch no refresh comes back
// to is dropped after a week.

import { deleteMeta, readMeta, readMetaWithPrefix, writeMeta } from './db';

const PREFIX = 'growth:part:';
const KEEP_MS = 7 * 86_400_000;

export interface PartRef {
  /** The file: a Google Play object's name, or an App Analytics file and part. */
  file: string;
  version: string;
}

interface KeptPart<T> {
  at: number;
  value: T;
}

const keyOf = (appId: string, part: PartRef) => `${PREFIX}${appId}:${part.version}:${part.file}`;

/**
 * One file's reading: the one kept, or what `read` downloads and works out,
 * kept before it is handed back. `keep` is false for a batch of one file,
 * which is written as soon as it's read. `onKept` runs when no download was
 * needed, for the progress count.
 */
export async function readPart<T>(
  appId: string,
  part: PartRef,
  read: () => Promise<T>,
  options: { keep: boolean; onKept?: () => void }
): Promise<T> {
  if (!options.keep) return read();
  const key = keyOf(appId, part);
  const kept = await readMeta<KeptPart<T>>(key).catch(() => undefined);
  if (kept && typeof kept === 'object' && 'value' in kept) {
    options.onKept?.();
    return kept.value;
  }
  const value = await read();
  await writeMeta(key, { at: Date.now(), value } satisfies KeptPart<T>);
  return value;
}

/**
 * Whether a file's reading is kept, from a refresh that read it whole and
 * stopped before its batch was written. Another pass over the same file
 * (the Google Play ratings history) can trust what that reading did.
 */
export async function hasPart(appId: string, part: PartRef): Promise<boolean> {
  const kept = await readMeta<KeptPart<unknown>>(keyOf(appId, part)).catch(() => undefined);
  return !!kept && typeof kept === 'object' && 'value' in kept;
}

/** The batch is written: its files' readings go. */
export async function dropParts(appId: string, parts: PartRef[]): Promise<void> {
  await deleteMeta(parts.map((part) => keyOf(appId, part)));
}

/** Readings older than a week, from a batch that no refresh finished. */
export async function dropOldParts(appId: string, now: number = Date.now()): Promise<void> {
  const rows = await readMetaWithPrefix<KeptPart<unknown> | undefined>(`${PREFIX}${appId}:`);
  const old = rows.filter((row) => !row.value || now - row.value.at > KEEP_MS).map((row) => row.key);
  await deleteMeta(old);
}
