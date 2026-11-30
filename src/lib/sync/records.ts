// One computer's document in a sync folder, and how every computer's are
// merged with what this computer has. Pure, so the rules are tested apart
// from any place or database.
//
// Each computer writes only its own document: every row it has, with the
// time the row last changed (`syncAt`), and every deletion it knows of. A
// sync reads the others' documents and, row by row, keeps the newest change.
// A deletion newer than a row's last change takes the row out everywhere; a
// change made after a deletion brings the row back. Deletions are kept for
// good, a few dozen bytes each: a computer that stopped syncing leaves its
// last document in the folder, naming rows deleted since, and a deletion
// forgotten would bring those rows back on every other computer.

export const DAY = 24 * 60 * 60 * 1000;

export type SyncedRow = Record<string, unknown> & { syncAt?: number };

export interface Tombstone {
  table: string;
  id: string;
  at: number;
}

export interface DeviceDocument {
  formatVersion: 1;
  /** The computer that wrote it; the document's name says the same. */
  device: string;
  /** What the person knows it as, for the UI: "Mac, desktop app". */
  deviceName: string;
  /** When it was written, by that computer's clock. */
  writtenAt: number;
  /** Every row that computer has, by table. */
  tables: Record<string, SyncedRow[]>;
  /** Rows deleted somewhere, so a sync elsewhere deletes them too. */
  deleted: Tombstone[];
}

const PREFIX = 'device-';

export function documentName(device: string): string {
  return `${PREFIX}${device}.json`;
}

/** The computer a document belongs to, from its name, or null for a file that isn't one. */
export function deviceOfDocument(name: string): string | null {
  const match = /^device-([a-z0-9]{4,40})\.json$/.exec(name);
  return match ? match[1] : null;
}

/** A document as read from a folder, or null when it doesn't read as one (from a newer build, or damaged). */
export function readDocument(body: unknown): DeviceDocument | null {
  if (!body || typeof body !== 'object') return null;
  const document = body as Partial<DeviceDocument>;
  if (document.formatVersion !== 1 || typeof document.device !== 'string' || !document.tables || typeof document.tables !== 'object') return null;
  const tables: Record<string, SyncedRow[]> = {};
  for (const [table, rows] of Object.entries(document.tables)) {
    if (Array.isArray(rows)) tables[table] = rows.filter((row): row is SyncedRow => !!row && typeof row === 'object');
  }
  const deleted = Array.isArray(document.deleted)
    ? document.deleted.filter((entry): entry is Tombstone => !!entry && typeof entry.table === 'string' && typeof entry.id === 'string' && typeof entry.at === 'number')
    : [];
  return {
    formatVersion: 1,
    device: document.device,
    deviceName: typeof document.deviceName === 'string' ? document.deviceName : 'Another computer',
    writtenAt: typeof document.writtenAt === 'number' ? document.writtenAt : 0,
    tables,
    deleted,
  };
}

export interface MergePlan {
  /** Rows to write here, by table: changed later elsewhere, or not here at all. */
  put: Record<string, SyncedRow[]>;
  /** Keys of rows to delete here, by table: deleted elsewhere after their last change here. */
  remove: Record<string, string[]>;
  /** Every deletion known, the newest per row, for this computer's own document. */
  deleted: Tombstone[];
}

/** When a row last changed, by the stamp of the computer that changed it (clock.ts). */
export const stampOf = (row: SyncedRow) => (typeof row.syncAt === 'number' ? row.syncAt : 0);

/**
 * Whether `next` is a later version of a row than `current`: one that reached
 * a state it never leaves outranks one that hasn't (`rank`), and otherwise the
 * newer stamp wins. A tie goes the same way on every computer.
 */
function newer(next: SyncedRow, current: SyncedRow, rank: number): boolean {
  if (rank !== 0) return rank > 0;
  const a = stampOf(next);
  const b = stampOf(current);
  if (a !== b) return a > b;
  return JSON.stringify(next) > JSON.stringify(current);
}

/**
 * Whether a row a merge brought is still written, decided as it is written:
 * the merge read this computer's rows a moment before (`was`, the row as it
 * read it), and the person can change or delete one meanwhile. Not when the
 * row here (`now`) changed since, nor when it is gone although the merge saw
 * it (deleted since, the deletion maybe still on its way), nor when a
 * deletion made here is no older than the row that came (`deletedAt`). A row
 * made here meanwhile stays when it is the newer.
 */
export function stillWritten(incoming: SyncedRow, now: SyncedRow | undefined, was: SyncedRow | undefined, deletedAt: number | undefined): boolean {
  if (now) return was ? stampOf(now) === stampOf(was) : stampOf(now) <= stampOf(incoming);
  if (was) return false;
  return deletedAt === undefined || deletedAt < stampOf(incoming);
}

/**
 * Merges every other computer's document with this computer's rows and
 * deletions. `keyOf` gives a row's key in its table. Tables this computer
 * doesn't know are left alone: a newer build's data stays in that build's
 * document until this one understands it.
 *
 * `rankOf` names the versions that beat any lower ranked one whatever the
 * stamps say: a record that a post went out, against the try before it, which
 * a clock set back could otherwise stamp later.
 */
export function mergeDocuments(
  local: { tables: Record<string, SyncedRow[]>; deleted: Tombstone[] },
  others: DeviceDocument[],
  keyOf: (table: string, row: SyncedRow) => string | null,
  rankOf: (table: string, row: SyncedRow) => number = () => 0
): MergePlan {
  const deletions = new Map<string, Tombstone>();
  for (const entry of [...local.deleted, ...others.flatMap((document) => document.deleted)]) {
    const key = `${entry.table}\u0000${entry.id}`;
    const known = deletions.get(key);
    if (!known || entry.at > known.at) deletions.set(key, entry);
  }

  const put: Record<string, SyncedRow[]> = {};
  const remove: Record<string, string[]> = {};
  for (const [table, rows] of Object.entries(local.tables)) {
    const here = new Map<string, SyncedRow>();
    for (const row of rows) {
      const key = keyOf(table, row);
      if (key !== null) here.set(key, row);
    }
    // The newest version of each row, among this computer's and every other's.
    const best = new Map(here);
    for (const document of others) {
      for (const row of document.tables[table] ?? []) {
        const key = keyOf(table, row);
        if (key === null) continue;
        const current = best.get(key);
        if (!current || newer(row, current, rankOf(table, row) - rankOf(table, current))) best.set(key, row);
      }
    }
    for (const [key, row] of best) {
      const deletion = deletions.get(`${table}\u0000${key}`);
      const gone = !!deletion && deletion.at >= stampOf(row);
      if (gone) {
        if (here.has(key)) (remove[table] ??= []).push(key);
        continue;
      }
      if (here.get(key) !== row) (put[table] ??= []).push(row);
    }
  }
  return { put, remove, deleted: Array.from(deletions.values()) };
}
