import { buildSync } from 'esbuild';
import { resolve } from 'node:path';
import type { Page } from '@playwright/test';
import { test, expect } from '../fixtures/test';

// The website AI driver (src/lib/ai/webDriverCore.ts), bundled as it ships
// and run in a made-up chat page: a message box, a Send button that answers,
// and a file box or none. A question about pictures (Ask AI) goes with its
// pictures or not at all; the start screen's pictures stay best-effort.

let bundled = '';
function driverSource(): string {
  if (bundled) return bundled;
  const src = resolve(__dirname, '../../../src');
  bundled = buildSync({
    stdin: { contents: "export { runSession } from '@/lib/ai/webDriverCore';", resolveDir: src, loader: 'ts' },
    bundle: true,
    format: 'iife',
    globalName: 'osgDriver',
    target: 'safari15',
    alias: { '@': src },
    write: false,
    logLevel: 'error',
  }).outputFiles[0].text;
  return bundled;
}

const PAGE = 'https://chat.e2e.example/';
const PICTURE = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';

/** A chat page: what Send sends (the words, and how many files the file box holds) is kept in window.__sent. */
function chatPage(withFileBox: boolean): string {
  return `<!doctype html><html><body>
    <textarea id="composer"></textarea>
    ${withFileBox ? '<input type="file" id="files" multiple style="display:none">' : ''}
    <button id="send">Send</button>
    <div id="log"></div>
    <script>
      document.getElementById('send').addEventListener('click', () => {
        const box = document.getElementById('files');
        window.__sent = { text: document.getElementById('composer').value, files: box ? box.files.length : 0 };
        setTimeout(() => {
          const turn = document.createElement('div');
          turn.className = 'assistant';
          turn.textContent = 'Answered';
          document.getElementById('log').append(turn);
        }, 200);
      });
    </script>
  </body></html>`;
}

/** The driver's selectors for that page. */
const adapter = (fileInput: string[]) => ({
  id: 'claude',
  label: 'Claude',
  url: PAGE,
  host: 'chat.e2e.example',
  hosts: ['chat.e2e.example'],
  tested: true,
  composer: ['#composer'],
  fileInput,
  send: ['#send'],
  streaming: ['#streaming'],
  assistantMessage: ['.assistant'],
});

async function run(page: Page, fileInput: string[], imagesRequired: boolean) {
  return page.evaluate(
    async ({ config, picture, imagesRequired }) => {
      const driver = (window as unknown as { osgDriver: { runSession(config: unknown, command: unknown, hooks: unknown): Promise<string> } }).osgDriver;
      try {
        const text = await driver.runSession(
          config,
          { prompt: 'What does this screen show?', images: [{ fileName: 'picture-1.png', dataUrl: picture }, { fileName: 'picture-2.png', dataUrl: picture }], imagesRequired },
          { progress: () => {}, isCancelled: () => false }
        );
        return { text, sent: (window as unknown as { __sent?: { text: string; files: number } }).__sent ?? null, typed: (document.getElementById('composer') as HTMLTextAreaElement).value };
      } catch (error) {
        const failure = error as { code?: string; message?: string };
        return { error: { code: failure.code, message: failure.message }, sent: (window as unknown as { __sent?: unknown }).__sent ?? null, typed: (document.getElementById('composer') as HTMLTextAreaElement).value };
      }
    },
    { config: adapter(fileInput), picture: PICTURE, imagesRequired }
  );
}

test.describe('the website AI driver and pictures', () => {
  test.skip(({ isDesktop }) => isDesktop, 'The driver is the same page code in every project');

  async function open(page: Page, withFileBox: boolean): Promise<void> {
    await page.route(PAGE, (route) => route.fulfill({ status: 200, contentType: 'text/html', body: chatPage(withFileBox) }));
    await page.goto(PAGE);
    await page.addScriptTag({ content: driverSource() });
  }

  test('a question about pictures on a page with nowhere to put them is never sent, and says why', async ({ page }) => {
    await open(page, false);
    // The site's file box isn't on the page.
    const missing = await run(page, ['#files'], true);
    expect(missing.error).toEqual({ code: 'no-pictures', message: 'Claude had nowhere to add the pictures, so nothing was sent. Remove the pictures, or pick another AI' });
    expect(missing.sent).toBeNull();
    expect(missing.typed).toBe('');
    // A site that takes no files at all.
    const none = await run(page, [], true);
    expect(none.error?.code).toBe('no-pictures');
    expect(none.sent).toBeNull();
  });

  test("the start screen's pictures stay best-effort: with nowhere to put them, the words still go", async ({ page }) => {
    await open(page, false);
    const sent = await run(page, ['#files'], false);
    expect(sent.error).toBeUndefined();
    expect(sent.text).toBe('Answered');
    expect(sent.sent).toEqual({ text: 'What does this screen show?', files: 0 });
  });

  test('with a file box, the pictures go into it and the question goes with them', async ({ page }) => {
    await open(page, true);
    const sent = await run(page, ['#files'], true);
    expect(sent.error).toBeUndefined();
    expect(sent.sent).toEqual({ text: 'What does this screen show?', files: 2 });
  });
});
