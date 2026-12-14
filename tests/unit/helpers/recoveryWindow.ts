// A browser window for src/lib/editorRecovery.ts in node: sessionStorage, the
// address with history.replaceState and location.replace, the page's own
// events and whether it is on screen. Each test file is bundled on its own, so
// each one that imports this gets its own window and its own copy of the
// module.

class MemoryStorage {
  readonly items = new Map<string, string>();
  get length() {
    return this.items.size;
  }
  key(index: number) {
    return [...this.items.keys()][index] ?? null;
  }
  getItem(key: string) {
    return this.items.get(key) ?? null;
  }
  setItem(key: string, value: string) {
    this.items.set(key, String(value));
  }
  removeItem(key: string) {
    this.items.delete(key);
  }
  clear() {
    this.items.clear();
  }
}

export const sessionStore = new MemoryStorage();
/** Every address location.replace was asked to load, in order. */
export const replaced: string[] = [];
const page = new EventTarget();
const doc = new EventTarget();
let href = 'https://app.test/';
let storageAvailable = true;
let visibility: 'visible' | 'hidden' = 'visible';
/** What history.state was handed with the last replaceState. */
export let lastHistoryState: unknown = undefined;
/** Next.js keeps its router's own state in history.state. */
const ROUTER_STATE = { __NA: true, __PRIVATE_NEXTJS_INTERNALS_TREE: ['tree'] };

export function setAddress(next: string): void {
  href = new URL(next, href).href;
}

export function address(): string {
  const url = new URL(href);
  return `${url.pathname}${url.search}${url.hash}`;
}

/** A locked down profile, whose sessionStorage getter throws. */
export function setStorageAvailable(available: boolean): void {
  storageAvailable = available;
}

/** A reload or a close the user asked for. A page that was killed fires none of this. */
export function leavePage(): void {
  page.dispatchEvent(new Event('pagehide'));
}

/** Back from the back-forward cache. */
export function returnFromCache(): void {
  page.dispatchEvent(Object.assign(new Event('pageshow'), { persisted: true }));
}

/** The app went to the background, or came back. */
export function setVisibility(state: 'visible' | 'hidden'): void {
  visibility = state;
  doc.dispatchEvent(new Event('visibilitychange'));
}

Object.defineProperty(doc, 'visibilityState', { get: () => visibility });

Object.assign(globalThis, {
  window: {
    get sessionStorage() {
      if (!storageAvailable) throw new DOMException('The operation is insecure.', 'SecurityError');
      return sessionStore;
    },
    location: {
      get href() {
        return href;
      },
      get search() {
        return new URL(href).search;
      },
      replace(next: string) {
        replaced.push(next);
      },
    },
    history: {
      state: ROUTER_STATE,
      replaceState(state: unknown, _title: string, next: string) {
        lastHistoryState = state;
        setAddress(next);
      },
    },
    addEventListener: page.addEventListener.bind(page),
    removeEventListener: page.removeEventListener.bind(page),
  },
  document: doc,
});
