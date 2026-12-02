import { buildSync } from 'esbuild';
import { resolve } from 'node:path';
import { test, expect } from '../fixtures/test';

// Social's account store (src/lib/social/store.ts) on its own, in each
// engine's real IndexedDB: what two connects at the same moment can and
// can't do. The store is bundled as it ships and runs in a page of its own,
// with a stand-in for the desktop app's commands that only records them.

let bundled = '';
function storeSource(): string {
  if (bundled) return bundled;
  const src = resolve(__dirname, '../../../src');
  const result = buildSync({
    stdin: {
      contents: "export { addAccount, loadSocial, removeAccount } from '@/lib/social/store'; export { socialDb } from '@/lib/social/db';",
      resolveDir: src,
      loader: 'ts',
    },
    bundle: true,
    format: 'iife',
    globalName: 'osgStore',
    target: 'safari15',
    alias: { '@': src },
    define: { 'process.env.NODE_ENV': '"production"', 'process.env': '{}' },
    write: false,
    logLevel: 'error',
  });
  bundled = result.outputFiles[0].text;
  return bundled;
}

const PAGE = 'https://social-store.test/';

test.describe("Social's account store", () => {
  // The desktop projects put their own stand-in of the app's commands in every page; this page brings its own.
  test.skip(({ isDesktop }) => isDesktop, 'The store runs alike in both; the web projects bring their own stand-in');

  test.beforeEach(async ({ page }) => {
    await page.route(`${PAGE}**`, (route) => route.fulfill({ status: 200, contentType: 'text/html', body: '<!doctype html><title>Store</title>' }));
    // The desktop app's commands, recorded: a sign-in window deleted is abs_social_web_forget.
    await page.addInitScript(() => {
      const calls: Array<[string, unknown]> = [];
      (window as unknown as { __calls: typeof calls }).__calls = calls;
      (window as unknown as { __TAURI_INTERNALS__: unknown }).__TAURI_INTERNALS__ = {
        transformCallback: () => 1,
        invoke: async (name: string, args: unknown) => {
          calls.push([name, args]);
          return name === 'abs_social_web_profiles' ? [] : null;
        },
      };
    });
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.goto(PAGE);
    await page.addScriptTag({ content: storeSource() });
    expect(errors).toEqual([]);
    expect(await page.evaluate(() => typeof (window as unknown as { osgStore?: unknown }).osgStore)).toBe('object');
  });

  test('two connects at once never give one sign-in window to two accounts, nor add one account twice', async ({ page }) => {
    const result = await page.evaluate(async () => {
      type Store = {
        loadSocial(): Promise<void>;
        addAccount(network: string, connected: unknown): Promise<{ id: string }>;
        socialDb(): { accounts: { toArray(): Promise<Array<{ remoteId: string }>> }; secrets: { toArray(): Promise<Array<{ accountId: string; values: { profile?: string } }>> } };
      };
      const store = (window as unknown as { osgStore: Store }).osgStore;
      await store.loadSocial();
      const connected = (remoteId: string, handle: string, profile: string) => ({ remoteId, handle, name: handle, details: { auth: 'browser', userId: remoteId }, secrets: { profile } });
      const shared = 'c'.repeat(32);
      // Two accounts, one window, at the same moment.
      const two = await Promise.allSettled([store.addAccount('x', connected('1', 'ant', shared)), store.addAccount('x', connected('2', 'bee', shared))]);
      // One account, connected twice at the same moment in two windows.
      const twice = await Promise.allSettled([store.addAccount('x', connected('3', 'cat', 'd'.repeat(32))), store.addAccount('x', connected('3', 'cat', 'e'.repeat(32)))]);
      const secrets = await store.socialDb().secrets.toArray();
      const accounts = await store.socialDb().accounts.toArray();
      return {
        two: two.map((outcome) => outcome.status).sort(),
        refused: two.flatMap((outcome) => (outcome.status === 'rejected' ? [String((outcome.reason as Error).message)] : [])),
        sharing: secrets.filter((row) => row.values.profile === shared).length,
        twice: twice.map((outcome) => outcome.status),
        cats: accounts.filter((account) => account.remoteId === '3').length,
      };
    });
    expect(result.two).toEqual(['fulfilled', 'rejected']);
    expect(result.refused[0]).toMatch(/That X window is @(ant|bee)'s/);
    expect(result.sharing).toBe(1);
    expect(result.twice).toEqual(['fulfilled', 'fulfilled']);
    expect(result.cats).toBe(1);
  });
});
