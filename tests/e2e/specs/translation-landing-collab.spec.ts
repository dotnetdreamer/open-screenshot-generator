import { chromium, type Browser, type BrowserContext, type Page } from '@playwright/test';
import { test, expect } from '../fixtures/test';

/**
 * A collaborator's edit made while a translation run waits on its engine
 * stays, in both editors: the run's strings go into the project as it is when
 * the engine answers, so a base text or a translation the other person changed
 * in the meantime keeps their change, and the strings that still fit go in and
 * reach them too. Committing the document the run began with put the other
 * person's edit back.
 *
 * Two editors in one room, each in a browser context of its own, so they meet
 * over WebRTC through a signalling relay, the way two people do. It needs the
 * local room (tests/e2e/tools/collab-rig.mjs) and an editor built against it,
 * and runs only with E2E_COLLAB_RIG set. Nothing reaches a real server: every
 * request that is not to this machine is refused.
 */

test.use({ actionTimeout: 30_000 });
test.describe.configure({ timeout: 240_000 });

const BOARD = 'collab_board';
const PROJECT_ID = 'proj_collab_translate';
// An invite is a 22 character share slug and a room key (links.ts).
const SLUG = 'translatelandingcollab';
const KEY = 'translation-landing-room-key';

type Element = Record<string, unknown> & { id: string; type: string; content?: string };
type Board = { id: string; elements: Element[]; localized?: Record<string, Record<string, { content?: string }>> };

function text(id: string, content: string, y: number) {
  return {
    id,
    type: 'text',
    name: id,
    position: { x: 80, y },
    size: { width: 1046, height: 220 },
    rotation: 0,
    scale: 1,
    content,
    fontSize: 24,
    color: '#111827',
    fontFamily: 'Inter',
    fontWeight: '700',
    textAlign: 'center',
  };
}

const PROJECT = [
  {
    id: BOARD,
    name: 'Habits',
    position: { x: 0, y: 0 },
    size: { width: 1206, height: 2622 },
    backgroundColor: '#FFFFFF',
    backgroundType: 'solid',
    zoom: 1,
    elements: [
      text('headline', 'Track every habit', 300),
      text('caption', 'Get started', 1100),
      text('subtitle', 'Never break a streak', 1900),
    ],
    localization: { baseLocale: 'en-US', locales: [{ code: 'fr-FR' }] },
  },
];

async function callTool(page: Page, name: string, args: Record<string, unknown>) {
  const response = (await page.evaluate(
    (message) => (window as unknown as { __osg: { mcp: (m: unknown) => Promise<unknown> } }).__osg.mcp(message),
    { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }
  )) as { result?: { content: { text?: string }[]; isError?: boolean } };
  const out = response.result?.content.map((part) => part.text ?? '').join('') ?? '';
  if (response.result?.isError) throw new Error(`${name}: ${out}`);
  return JSON.parse(out);
}

const board = async (page: Page) => (await callTool(page, 'get_artboard', { artboardId: BOARD })) as Board;
const frenchOf = (after: Board, id: string) => after.localized?.['fr-FR']?.[id]?.content;
const baseOf = (after: Board, id: string) => after.elements.find((el) => el.id === id)?.content;

/**
 * One person's editor, signed in, holding the project on this device and
 * joined to the room through the invite link.
 */
async function joinRoom(browser: Browser, baseURL: string, who: { id: string; name: string }): Promise<{ context: BrowserContext; page: Page }> {
  const context = await browser.newContext({ baseURL });
  await context.route(
    (url) => !['localhost', '127.0.0.1'].includes(url.hostname),
    (route) => route.abort()
  );
  await context.addInitScript(
    ({ who, slug, projectId }) => {
      (window as unknown as { __OSG_HEADLESS: boolean }).__OSG_HEADLESS = true;
      localStorage.setItem(
        'open-screenshot-generator.account',
        JSON.stringify({ provider: 'github', accessToken: `rig-${who.id}`, account: { id: who.id, name: who.name } })
      );
      localStorage.setItem(
        'open-screenshot-generator.discover.session',
        JSON.stringify({ token: `rig-${who.id}`, viewer: { id: `viewer-${who.id}`, name: who.name }, provider: 'github', accountId: who.id })
      );
      // The room was joined here before, so the invite opens this device's copy.
      localStorage.setItem('open-screenshot-generator.collab.joined', JSON.stringify({ [slug]: projectId }));
    },
    { who, slug: SLUG, projectId: PROJECT_ID }
  );
  const page = await context.newPage();
  await page.goto('/');
  await page.waitForFunction(() => (window as unknown as { __osg?: { ready: boolean } }).__osg?.ready === true, null, { timeout: 120_000 });
  await page.evaluate(
    ({ data, id }) =>
      (window as unknown as { __osg: { loadProject: (d: unknown[], n: string, i: string) => Promise<boolean> } }).__osg.loadProject(data, 'Habits', id),
    { data: PROJECT, id: PROJECT_ID }
  );
  await page.goto(`/?collab=${SLUG}#k=${KEY}`);
  await page.waitForFunction(() => (window as unknown as { __osg?: { ready: boolean } }).__osg?.ready === true, null, { timeout: 120_000 });
  return { context, page };
}

/** Holds the free translator's answer until release(), as translation-landing.spec.ts does. */
async function holdTranslations(page: Page) {
  let release!: () => void;
  const released = new Promise<void>((resolve) => (release = resolve));
  let asked!: () => void;
  const requested = new Promise<void>((resolve) => (asked = resolve));
  await page.route(
    (url) => /\/(health|detect)$/.test(url.pathname),
    (route) => route.fulfill({ status: 200, contentType: 'application/json', body: '{"status":"ok"}' })
  );
  await page.route(
    (url) => url.pathname.endsWith('/translate'),
    async (route) => {
      asked();
      await released;
      const body = JSON.parse(route.request().postData() ?? '{}') as { q: string | string[]; target: string };
      const list = Array.isArray(body.q) ? body.q : [body.q];
      const out = list.map((value) => `${value} (${body.target})`);
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ translatedText: Array.isArray(body.q) ? out : out[0] }),
      });
    }
  );
  return { requested, release };
}

test("a collaborator's edits made while translate_locales waits stay, in both editors", async ({ isDesktop }, testInfo) => {
  test.skip(!process.env.E2E_COLLAB_RIG, 'Needs the local room: see tests/e2e/tools/collab-rig.mjs');
  test.skip(isDesktop, 'Held through the free translator, which the web build uses');
  const baseURL = String(testInfo.project.use.baseURL);
  // Real host addresses, so two contexts on one machine find each other.
  const browser = await chromium.launch({ args: ['--disable-features=WebRtcHideLocalIpsWithMdns'] });
  try {
    const ana = await joinRoom(browser, baseURL, { id: 'ana', name: 'Ana' });
    const ben = await joinRoom(browser, baseURL, { id: 'ben', name: 'Ben' });
    await expect(ana.page.getByTitle('Editing together with Ben')).toBeVisible({ timeout: 60_000 });
    await expect(ben.page.getByTitle('Editing together with Ana')).toBeVisible({ timeout: 60_000 });

    const held = await holdTranslations(ana.page);
    const call = callTool(ana.page, 'translate_locales', { locales: ['fr-FR'] });
    await held.requested;

    // While Ana's engine works, Ben types French for the subtitle, then rewords
    // the headline. Ana's design tools wait in line behind her run, so her
    // canvas is what shows his edits arriving.
    await callTool(ben.page, 'set_localized_text', { artboardId: BOARD, elementId: 'subtitle', locale: 'fr-FR', text: 'Ne jamais casser' });
    await callTool(ben.page, 'update_element', { artboardId: BOARD, elementId: 'headline', content: 'Track each habit' });
    await expect(ana.page.locator('[data-element-id="headline"]')).toContainText('Track each habit', { timeout: 30_000 });
    held.release();
    const result = (await call) as { runs: { translated: number; changed: number }[] };

    // Ana: Ben's edits stay; the headline's draft was of the old words and the
    // subtitle's would have replaced his French, so only the caption's goes in.
    const anaAfter = await board(ana.page);
    expect(baseOf(anaAfter, 'headline')).toBe('Track each habit');
    expect(frenchOf(anaAfter, 'headline')).toBeUndefined();
    expect(frenchOf(anaAfter, 'subtitle')).toBe('Ne jamais casser');
    expect(frenchOf(anaAfter, 'caption')).toBe('Get started (fr)');
    expect(result.runs).toEqual([expect.objectContaining({ translated: 1, changed: 2 })]);

    // Ben: the caption's French reaches him, and nothing of his is undone.
    await expect.poll(async () => frenchOf(await board(ben.page), 'caption'), { timeout: 30_000 }).toBe('Get started (fr)');
    const benAfter = await board(ben.page);
    expect(baseOf(benAfter, 'headline')).toBe('Track each habit');
    expect(frenchOf(benAfter, 'subtitle')).toBe('Ne jamais casser');
    expect(frenchOf(benAfter, 'headline')).toBeUndefined();

    await ana.context.close();
    await ben.context.close();
  } finally {
    await browser.close();
  }
});
