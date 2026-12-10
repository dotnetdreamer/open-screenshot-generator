// Where fontsNotHere.ts keeps its record: a Dexie database of its own, as the
// picture library's is (src/lib/cutout/libraryDb.ts). A table in
// ProjectDatabase would need a new schema version, and a build from before it
// could then not open the projects at all.

import Dexie, { type Table } from 'dexie';
import type { BundledFontMeta } from './types';

export interface FontsNotHereRow {
  /** The LOCAL project id. */
  projectId: string;
  /** The fonts the project came without, as its document listed them. */
  fonts: BundledFontMeta[];
}

class FontsNotHereDatabase extends Dexie {
  projects!: Table<FontsNotHereRow, string>;

  constructor() {
    super('OpenScreenshotGeneratorFontsNotHere');
    this.version(1).stores({ projects: 'projectId' });
  }
}

let database: FontsNotHereDatabase | null = null;

/** The record's table. The database opens on first use. */
export function fontsNotHereTable(): Table<FontsNotHereRow, string> {
  if (!database) {
    const created = new FontsNotHereDatabase();
    // As in src/database.ts: another window on a newer schema closes this
    // one's connection rather than being blocked by it.
    created.on('versionchange', () => {
      created.close();
      return false;
    });
    database = created;
  }
  return database.projects;
}
