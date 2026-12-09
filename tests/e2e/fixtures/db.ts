import type { Page } from '@playwright/test';

/**
 * Direct access to the app's local database from a test.
 *
 * The editor keeps every project in Dexie (`ProjectDatabase`, src/database.ts),
 * so "did the edit persist" is answerable without a reload, and a test can
 * start from a known project instead of clicking one into existence.
 *
 * Everything here uses the raw IndexedDB API rather than Dexie: the test runs
 * in the page, the page's Dexie instance is a module-local binding the app
 * never exposes on `window`, and opening the same database a second time with
 * a version number would fight the app's own connection. Opening WITHOUT a
 * version joins whatever schema is already there, which is exactly what a test
 * wants.
 */

export const DB_NAME = 'ProjectDatabase';

/** The eight tables in src/database.ts. */
export type StoreName =
  | 'projects'
  | 'operations'
  | 'media'
  | 'fonts'
  | 'discoverPosts'
  | 'cloudLinks'
  | 'projectVersions'
  | 'accountLinks';

/** A project row, narrowed to the fields a test cares about. */
export interface StoredProject {
  id: string;
  name: string;
  timestamp: number;
  projectData: unknown;
}

/** Read every row of one table. */
export function readAll<T>(page: Page, store: StoreName): Promise<T[]> {
  return page.evaluate(
    ({ dbName, storeName }) =>
      new Promise<T[]>((resolve, reject) => {
        const open = indexedDB.open(dbName);
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const db = open.result;
          if (!db.objectStoreNames.contains(storeName)) {
            db.close();
            resolve([]);
            return;
          }
          const request = db.transaction(storeName, 'readonly').objectStore(storeName).getAll();
          request.onerror = () => {
            db.close();
            reject(request.error);
          };
          request.onsuccess = () => {
            db.close();
            resolve(request.result as T[]);
          };
        };
      }),
    { dbName: DB_NAME, storeName: store }
  ) as Promise<T[]>;
}

/** Every project the editor has saved locally. */
export function readProjects(page: Page): Promise<StoredProject[]> {
  return readAll<StoredProject>(page, 'projects');
}

/** Write a row straight into a table. Reload the page for the app to see it. */
export async function put(page: Page, store: StoreName, row: unknown): Promise<void> {
  await page.evaluate(
    ({ dbName, storeName, value }) =>
      new Promise<void>((resolve, reject) => {
        const open = indexedDB.open(dbName);
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const db = open.result;
          const tx = db.transaction(storeName, 'readwrite');
          tx.objectStore(storeName).put(value);
          tx.oncomplete = () => {
            db.close();
            resolve();
          };
          tx.onerror = () => {
            db.close();
            reject(tx.error);
          };
        };
      }),
    { dbName: DB_NAME, storeName: store, value: row }
  );
}

/**
 * Wait until the editor has committed a project row that satisfies `predicate`.
 *
 * Saving is debounced behind `handleArtboardsUpdate`, so asserting on the
 * database straight after a click is a race. This polls instead.
 */
export async function waitForProject(
  page: Page,
  predicate: (project: StoredProject) => boolean,
  timeout = 15_000
): Promise<StoredProject> {
  const deadline = Date.now() + timeout;
  let last: StoredProject[] = [];
  while (Date.now() < deadline) {
    last = await readProjects(page);
    const hit = last.find(predicate);
    if (hit) return hit;
    await page.waitForTimeout(250);
  }
  throw new Error(
    `No project matched within ${timeout}ms. ${last.length} row(s) present: ${last
      .map((p) => `${p.id}:${p.name}`)
      .join(', ')}`
  );
}

/** Where holdProjects keeps its controls in the page. */
type HoldWindow = { __E2E_HOLD__: { release(): void; handOver(): void } };

/** A read-write transaction on `projects`, held open from the test. */
export interface ProjectsHold {
  /** End the hold. Every read that queued behind it goes through. */
  release(): Promise<void>;
  /**
   * End the hold and start the next one in the same task. A read the app
   * already started goes through, and the next one it starts waits again.
   */
  handOver(): Promise<void>;
}

/**
 * Hold the `projects` store (or the one named), so that every read the app
 * starts on it from now on waits until the hold ends.
 *
 * IndexedDB runs transactions on one store in the order they were made, so a
 * read-write transaction kept alive here (it keeps asking for a key that is
 * not there) parks the editor at the point where it has picked a project and
 * is still reading it. That is the moment the races over opening a project
 * happen in, and without the hold it lasts a few milliseconds. Another store
 * holds the same way: `media` parks an open from the account or the cloud
 * while it writes the project's pictures, before the project itself.
 */
export function holdProjects(page: Page, storeName: StoreName = 'projects'): Promise<ProjectsHold> {
  return holdStore(page, DB_NAME, storeName);
}

/** The database the undo stacks of tabs live in (src/lib/tabs/historyStore.ts), apart from the projects. */
export const UNDO_DB_NAME = 'OpenScreenshotGeneratorUndo';

/**
 * Hold one of the undo stacks' stores, the way holdProjects holds a project
 * store: `stacks` parks a tab on its way to another window while it writes its
 * undo stack, with its lock still held.
 */
export function holdUndoStacks(page: Page, storeName: 'stacks' | 'entries' = 'stacks'): Promise<ProjectsHold> {
  return holdStore(page, UNDO_DB_NAME, storeName);
}

/** The database the picture library's rows live in (src/lib/cutout/libraryDb.ts). */
export const LIBRARY_DB_NAME = 'OpenScreenshotGeneratorLibrary';

/** Hold the picture library's rows, the way holdProjects holds the projects. */
export function holdLibraryImages(page: Page): Promise<ProjectsHold> {
  return holdStore(page, LIBRARY_DB_NAME, 'images');
}

/**
 * Hold one of Growth's stores (src/lib/growth/db.ts), the way holdProjects
 * holds a project store: `meta` parks clearing Apple Ads' popularity reasons,
 * which runs before an ad account pick is saved.
 */
export function holdGrowthStore(page: Page, storeName = 'meta'): Promise<ProjectsHold> {
  return holdStore(page, 'OpenScreenshotGeneratorGrowth', storeName);
}

async function holdStore(page: Page, dbName: string, storeName: string): Promise<ProjectsHold> {
  await page.evaluate(
    ({ dbName, storeName }) =>
      new Promise<void>((resolve, reject) => {
        const open = indexedDB.open(dbName);
        // A database made here would be an empty one, which the app could not
        // upgrade while this connection is open. Only one the app made is held.
        open.onupgradeneeded = () => open.transaction?.abort();
        open.onerror = () => reject(new Error(`${dbName} is not there yet`));
        open.onsuccess = () => {
          const db = open.result;
          if (!db.objectStoreNames.contains(storeName)) {
            db.close();
            reject(new Error(`${dbName} has no ${storeName} store yet`));
            return;
          }
          let stop = () => {};
          const start = () => {
            let stopped = false;
            const store = db.transaction(storeName, 'readwrite').objectStore(storeName);
            const spin = () => {
              if (!stopped) store.get('__e2e_hold__').onsuccess = spin;
            };
            spin();
            stop = () => {
              stopped = true;
            };
          };
          start();
          (window as unknown as HoldWindow).__E2E_HOLD__ = {
            release: () => {
              stop();
              db.close();
            },
            handOver: () => {
              stop();
              start();
            },
          };
          resolve();
        };
      }),
    { dbName, storeName }
  );
  return {
    release: () => page.evaluate(() => (window as unknown as HoldWindow).__E2E_HOLD__.release()),
    handOver: () => page.evaluate(() => (window as unknown as HoldWindow).__E2E_HOLD__.handOver()),
  };
}

/**
 * Delete the whole database.
 *
 * Playwright gives every test a fresh browser context, so this is NOT needed
 * for isolation. It is here for the tests that reload mid-test and want the
 * app to take the empty-database branch again.
 */
export async function deleteDatabase(page: Page): Promise<void> {
  await page.evaluate(
    (dbName) =>
      new Promise<void>((resolve) => {
        const request = indexedDB.deleteDatabase(dbName);
        request.onsuccess = () => resolve();
        request.onerror = () => resolve();
        // A live connection in the page blocks the delete. The caller reloads
        // straight after, which drops it, so do not hang here.
        request.onblocked = () => resolve();
      }),
    DB_NAME
  );
}
