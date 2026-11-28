import type { Locator, Page } from '@playwright/test';
import { test, expect } from '../fixtures/test';
import { readProjects } from '../fixtures/db';
import { Editor } from '../helpers/editor';

/**
 * A translation run reads the project when it begins, and its engine answers
 * seconds or a minute later. Whatever a person does in that wait stays: an
 * undo, a deleted layer, a pasted one. The run's strings go into the project
 * as it is when the engine answers, each only where its layer, its language,
 * the base text it translates and the text it replaces are as they were when
 * the run began, as one undo step. Committing the document the run began with
 * put every one of those edits back.
 *
 * Every flow that translates is driven here, with the free translator's answer
 * held until the wait has been used: the artboard's Translate, Update
 * translations, the translations table (saved after its run), the language
 * manager's drafting, the design tools translate_locales and add_locales, and,
 * for a project with no languages, the Translate dialog, which writes over the
 * text itself. The keys are pressed while a dialog is up, the way a person can
 * press them. An edit from a collaborator is in
 * translation-landing-collab.spec.ts, which needs a second editor in the room.
 */

test.use({ actionTimeout: 30_000 });
test.describe.configure({ timeout: 180_000 });

const BOARD = 'tr_board';
const SUBTITLE = 'Never break a streak';
const EDITED_SUBTITLE = 'Keep every streak';

type Element = Record<string, unknown> & { id: string; type: string; content?: string };
type Board = { id: string; elements: Element[]; localized?: Record<string, Record<string, { content?: string; origin?: string }>> };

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

/** One artboard: a headline, a caption and a subtitle, in English with French added. */
function project(localized?: Board['localized']) {
  return [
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
        text('subtitle', SUBTITLE, 1900),
      ],
      localization: { baseLocale: 'en-US', locales: [{ code: 'fr-FR' }] },
      ...(localized ? { localized } : {}),
    },
  ];
}

/** Calls one design tool through the page's bridge and returns its parsed answer. */
async function callTool(page: Page, name: string, args: Record<string, unknown>) {
  const response = (await page.evaluate(
    (message) => (window as unknown as { __osg: { mcp: (m: unknown) => Promise<unknown> } }).__osg.mcp(message),
    { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }
  )) as { result?: { content: { text?: string }[]; isError?: boolean } };
  const out = response.result?.content.map((part) => part.text ?? '').join('') ?? '';
  if (response.result?.isError) throw new Error(`${name}: ${out}`);
  return JSON.parse(out);
}

async function loadProject(page: Page, boards: unknown[], id: string): Promise<void> {
  await page.evaluate(
    ({ data, id }) =>
      (window as unknown as { __osg: { loadProject: (d: unknown[], n: string, i: string) => Promise<boolean> } }).__osg.loadProject(data, 'Habits', id),
    { data: boards, id }
  );
}

/** The editor with no start screen, its design tools ready, holding `boards` as project `id`. */
async function openProject(page: Page, id: string, boards: unknown[] = project()): Promise<void> {
  await page.addInitScript(() => {
    (window as unknown as { __OSG_HEADLESS: boolean }).__OSG_HEADLESS = true;
  });
  await new Editor(page).goto();
  await page.waitForFunction(() => (window as unknown as { __osg?: { ready: boolean } }).__osg?.ready === true);
  await loadProject(page, boards, id);
  await expect(page.locator('[data-element-id="caption"]')).toBeVisible({ timeout: 30_000 });
}

/**
 * Holds every answer of the app's free translator until release(), then gives
 * each string back with its language after it: "Get started (fr)". The /health
 * probe a run makes first is answered at once. Nothing reaches a real server.
 */
async function holdTranslations(page: Page) {
  let release!: () => void;
  const released = new Promise<void>((resolve) => (release = resolve));
  let asked!: () => void;
  const requested = new Promise<void>((resolve) => (asked = resolve));
  let answered = 0;
  await page.route(
    (url) => /\/(health|detect)$/.test(url.pathname),
    (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: new URL(route.request().url()).pathname.endsWith('/detect') ? '[]' : '{"status":"ok"}',
      })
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
      answered++;
    }
  );
  return { requested, release, answered: () => answered };
}

async function board(page: Page): Promise<Board> {
  return (await callTool(page, 'get_artboard', { artboardId: BOARD })) as Board;
}

/**
 * What there is to undo, delete and paste once the run waits: the subtitle
 * reworded (one undo step), and the caption selected and copied.
 */
async function prepare(page: Page): Promise<void> {
  await callTool(page, 'update_element', { artboardId: BOARD, elementId: 'subtitle', content: EDITED_SUBTITLE });
  await expect.poll(async () => (await board(page)).elements.find((el) => el.id === 'subtitle')?.content).toBe(EDITED_SUBTITLE);
  const caption = page.locator('[data-element-id="caption"]');
  await caption.scrollIntoViewIfNeeded();
  const box = (await caption.boundingBox())!;
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await page.keyboard.press('Control+c');
}

/**
 * The layers as they read now, base text and all: through the design tools
 * when no tool is running, or off the canvas, which shows the base language,
 * while one is (the tools wait in line behind it).
 */
async function layers(page: Page, from: 'tools' | 'canvas'): Promise<Array<[string, string]>> {
  if (from === 'tools') return (await board(page)).elements.map((el) => [el.id, el.content ?? '']);
  return page
    .locator(`[data-artboard-dom-id="${BOARD}"] [data-element-id]`)
    .evaluateAll((nodes) => nodes.map((node) => [node.getAttribute('data-element-id') ?? '', (node.textContent ?? '').trim()] as [string, string]));
}

/**
 * What a person does from the keyboard while the engine works, seen to land
 * before the answer comes. "undo" takes back the subtitle's rewording; an undo
 * also drops the selection, so Delete and Paste are the other way through the
 * wait: the selected caption deleted, then its copy pasted. "undo-language"
 * takes back a language that has just gone in (read afterwards).
 */
async function meddle(
  page: Page,
  what: 'undo' | 'undo-language' | 'delete-paste',
  from: 'tools' | 'canvas',
  inFront: Locator = page.getByRole('dialog').filter({ hasText: 'Translating' })
): Promise<void> {
  // A dialog is in front (Translating, or the Translate dialog itself); the
  // keys still reach the canvas.
  await expect(inFront).toBeVisible();
  if (what !== 'delete-paste') {
    await page.keyboard.press('Control+z');
    if (what === 'undo') await expect.poll(() => layers(page, from)).toContainEqual(['subtitle', SUBTITLE]);
    return;
  }
  await page.keyboard.press('Delete');
  await expect.poll(async () => (await layers(page, from)).map(([id]) => id)).not.toContain('caption');
  await page.keyboard.press('Control+v');
  await expect.poll(async () => (await layers(page, from)).filter(([, content]) => content === 'Get started').length).toBe(1);
}

/** The deletion and the paste are still there: no caption, one copy of it under another id. */
function expectDeletedAndPasted(after: Board): void {
  expect(after.elements.map((el) => el.id)).not.toContain('caption');
  const copies = after.elements.filter((el) => el.content === 'Get started');
  expect(copies, 'the pasted copy').toHaveLength(1);
  expect(copies[0].id).not.toBe('caption');
}

const subtitleOf = (after: Board) => after.elements.find((el) => el.id === 'subtitle')?.content;
const frenchOf = (after: Board, id: string) => after.localized?.['fr-FR']?.[id]?.content;
const germanOf = (after: Board, id: string) => after.localized?.['de-DE']?.[id]?.content;

/** What an undo during the run leaves: the subtitle's own words back, and its draft (of the reworded ones) left out. */
function expectUndoKept(after: Board, translationOf: (after: Board, id: string) => string | undefined, suffix: string): void {
  expect(subtitleOf(after), 'the undo stays').toBe(SUBTITLE);
  expect(translationOf(after, 'subtitle')).toBeUndefined();
  expect(translationOf(after, 'headline')).toBe(`Track every habit (${suffix})`);
  expect(translationOf(after, 'caption')).toBe(`Get started (${suffix})`);
}

/** What a deletion and a paste during the run leave: both, and no draft for the deleted caption. */
function expectDeletePasteKept(after: Board, translationOf: (after: Board, id: string) => string | undefined, suffix: string): void {
  expectDeletedAndPasted(after);
  expect(translationOf(after, 'caption')).toBeUndefined();
  expect(translationOf(after, 'headline')).toBe(`Track every habit (${suffix})`);
  expect(translationOf(after, 'subtitle')).toBe(`${EDITED_SUBTITLE} (${suffix})`);
}

const openSwitcher = (page: Page) => page.locator('button[title^="Showing "]').first().click();

test.beforeEach(({ isDesktop }) => {
  // The desktop project translates with Claude Code through its stand-in, so
  // the free translator held here is never asked there.
  test.skip(isDesktop, 'Held through the free translator, which the web build uses');
});

test('translate_locales keeps an undo made while it waits, and saves as one step', async ({ page }) => {
  await openProject(page, 'proj_tr_tool_undo');
  await prepare(page);
  const held = await holdTranslations(page);

  const call = callTool(page, 'translate_locales', { locales: ['fr-FR'] });
  await held.requested;
  await meddle(page, 'undo', 'canvas');
  held.release();
  const result = (await call) as { runs: { locale: string; translated: number; changed: number }[] };

  expectUndoKept(await board(page), frenchOf, 'fr');
  expect(result.runs).toEqual([expect.objectContaining({ locale: 'fr-FR', translated: 2, changed: 1 })]);

  // One step: a single undo takes the translation back and nothing else.
  await new Editor(page).undoButton.click();
  await expect.poll(async () => frenchOf(await board(page), 'headline')).toBeUndefined();
  expect(frenchOf(await board(page), 'caption')).toBeUndefined();
  expect(subtitleOf(await board(page))).toBe(SUBTITLE);
});

test('translate_locales keeps a deletion and a paste made while it waits', async ({ page }) => {
  await openProject(page, 'proj_tr_tool_delete');
  await prepare(page);
  const held = await holdTranslations(page);

  const call = callTool(page, 'translate_locales', { locales: ['fr-FR'] });
  await held.requested;
  await meddle(page, 'delete-paste', 'canvas');
  held.release();
  const result = (await call) as { runs: { locale: string; translated: number; changed: number }[] };

  expectDeletePasteKept(await board(page), frenchOf, 'fr');
  expect(result.runs).toEqual([expect.objectContaining({ locale: 'fr-FR', translated: 2, changed: 1 })]);
});

test("the artboard's Translate keeps a deletion and a paste made while it waits", async ({ page }) => {
  await openProject(page, 'proj_tr_artboard');
  await callTool(page, 'set_locale', { locale: 'fr-FR' });
  await prepare(page);
  const held = await holdTranslations(page);

  const wrapper = page.locator('div.relative.mt-4').filter({ has: page.locator(`[data-artboard-dom-id="${BOARD}"]`) }).last();
  await wrapper.locator('button:has(svg.lucide-languages)').first().click();
  await held.requested;
  await meddle(page, 'delete-paste', 'tools');
  held.release();

  await expect.poll(async () => frenchOf(await board(page), 'headline'), { timeout: 30_000 }).toBe('Track every habit (fr)');
  expectDeletePasteKept(await board(page), frenchOf, 'fr');
});

test('Update translations keeps an undo made while it waits', async ({ page }) => {
  // Every French string is a machine one whose English has changed since.
  const stale = (content: string) => ({ content, origin: 'auto', sourceHash: 'stale' });
  await openProject(
    page,
    'proj_tr_update',
    project({ 'fr-FR': { headline: stale('Suivez'), caption: stale('Commencer'), subtitle: stale('Jamais') } })
  );
  await callTool(page, 'set_locale', { locale: 'fr-FR' });
  await prepare(page);
  const held = await holdTranslations(page);

  await openSwitcher(page);
  await page.getByRole('menuitem', { name: 'Update translations' }).click();
  await held.requested;
  await meddle(page, 'undo', 'tools');
  held.release();

  await expect.poll(async () => frenchOf(await board(page), 'headline'), { timeout: 30_000 }).toBe('Track every habit (fr)');
  const after = await board(page);
  expect(subtitleOf(after), 'the undo stays').toBe(SUBTITLE);
  expect(frenchOf(after, 'caption')).toBe('Get started (fr)');
  // The subtitle keeps the French it had: the draft was of the reworded English.
  expect(frenchOf(after, 'subtitle')).toBe('Jamais');
});

for (const what of ['undo', 'delete-paste'] as const) {
  test(`the translations table saves its run onto the project as it is at Save, after ${what === 'undo' ? 'an undo' : 'a deletion and a paste'} during the run`, async ({ page }) => {
    await openProject(page, `proj_tr_table_${what}`);
    await prepare(page);
    const held = await holdTranslations(page);

    await openSwitcher(page);
    await page.getByRole('menuitem', { name: 'Translations table' }).click();
    const table = page.getByRole('dialog').filter({ has: page.getByRole('button', { name: 'Translate empty' }) });
    await table.getByRole('button', { name: 'Translate empty' }).click();
    await held.requested;
    await meddle(page, what, 'tools');
    held.release();
    await expect(table.getByText(/^3 strings translated/)).toBeVisible({ timeout: 30_000 });
    await table.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(table).toBeHidden();

    const after = await board(page);
    if (what === 'undo') expectUndoKept(after, frenchOf, 'fr');
    else expectDeletePasteKept(after, frenchOf, 'fr');
    // The one string that no longer fits did not go in, and the table says so.
    await expect(page.getByText('1 string was not saved', { exact: true })).toBeVisible();

    await new Editor(page).undoButton.click();
    await expect.poll(async () => frenchOf(await board(page), 'headline')).toBeUndefined();
  });
}

const openTable = async (page: Page) => {
  await openSwitcher(page);
  await page.getByRole('menuitem', { name: 'Translations table' }).click();
  return page.getByRole('dialog').filter({ has: page.getByRole('button', { name: 'Translate empty' }) });
};

test('a string typed into the table is not saved over an English text that changed while the table was open', async ({ page }) => {
  await openProject(page, 'proj_tr_typed');
  const table = await openTable(page);
  await table.getByPlaceholder('(Track every habit)').fill('Suivez chaque habitude');
  await table.getByPlaceholder('(Get started)').fill('Commencer');
  // While the table is open, the headline's English changes: here a design
  // tool, in a live session a collaborator.
  await callTool(page, 'update_element', { artboardId: BOARD, elementId: 'headline', content: 'Track each habit' });
  await table.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(table).toBeHidden();

  const after = await board(page);
  expect(after.elements.find((el) => el.id === 'headline')?.content, 'the change made meanwhile stays').toBe('Track each habit');
  expect(frenchOf(after, 'headline'), 'French for the old English is not saved').toBeUndefined();
  expect(frenchOf(after, 'caption')).toBe('Commencer');
  await expect(page.getByText('1 string was not saved', { exact: true })).toBeVisible();
});

test("the translations table keeps every run of a session: a second language's run leaves the first one's strings", async ({ page }) => {
  const boards = project();
  boards[0].localization = { baseLocale: 'en-US', locales: [{ code: 'fr-FR' }, { code: 'de-DE' }] };
  await openProject(page, 'proj_tr_two_runs', boards);
  const engine = await holdTranslations(page);
  engine.release();
  const table = await openTable(page);
  const progress = page.getByRole('dialog').filter({ hasText: 'Translating' });

  for (const [index, code] of (['fr-FR', 'de-DE'] as const).entries()) {
    await table.getByRole('combobox', { name: 'Languages shown' }).click();
    await page.getByRole('option', { name: new RegExp(code) }).click();
    await table.getByRole('button', { name: 'Translate empty' }).click();
    await expect.poll(() => engine.answered()).toBe(index + 1);
    await expect(progress).toBeHidden();
  }
  await table.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(table).toBeHidden();

  const after = await board(page);
  for (const id of ['headline', 'caption', 'subtitle']) {
    expect(frenchOf(after, id), `French for ${id}`).toMatch(/ \(fr\)$/);
    expect(germanOf(after, id), `German for ${id}`).toMatch(/ \(de\)$/);
  }
});

test('the language manager adds the language at once and drafts it onto the project as it is when the engine answers', async ({ page }) => {
  await openProject(page, 'proj_tr_manager');
  await prepare(page);
  const held = await holdTranslations(page);

  await openSwitcher(page);
  await page.getByRole('menuitem', { name: 'Manage languages' }).click();
  const manager = page.getByRole('dialog').filter({ hasText: 'Languages' });
  await manager.getByRole('textbox', { name: 'Search languages' }).fill('German');
  await manager.locator('#locale-de-DE').click();
  const seed = manager.getByLabel('Fill in machine translations to start from');
  await expect(seed).toBeEnabled({ timeout: 15_000 });
  if ((await seed.getAttribute('aria-checked')) !== 'true') await seed.click();
  await manager.getByRole('button', { name: /^(Add \d+ languages?|Save languages)$/ }).click();
  await held.requested;
  // German is in the project while its drafts are on their way. Soft, so a
  // build that holds the language back still shows what the drafts did.
  const during = (await callTool(page, 'list_locales', {})) as { locales: { code: string }[] };
  expect.soft(during.locales.map((entry) => entry.code)).toContain('de-DE');
  await meddle(page, 'delete-paste', 'tools');
  held.release();

  await expect.poll(async () => germanOf(await board(page), 'headline'), { timeout: 30_000 }).toBe('Track every habit (de)');
  expectDeletePasteKept(await board(page), germanOf, 'de');
});

test('add_locales drafting writes nothing for a language undone while it waits', async ({ page }) => {
  await openProject(page, 'proj_tr_add');
  await prepare(page);
  const held = await holdTranslations(page);

  const call = callTool(page, 'add_locales', { locales: ['de-DE'], machineTranslate: true, autoFont: false });
  await held.requested;
  // The undo takes the language back: it went in at once, as a step of its own.
  await meddle(page, 'undo-language', 'canvas');
  held.release();
  const result = (await call) as { translation?: { runs: { translated: number; changed: number }[] } };

  const after = await board(page);
  const locales = (await callTool(page, 'list_locales', {})) as { locales: { code: string }[] };
  expect(locales.locales.map((entry) => entry.code)).not.toContain('de-DE');
  expect(after.localized?.['de-DE']).toBeUndefined();
  expect(subtitleOf(after), 'the edit before it stays').toBe(EDITED_SUBTITLE);
  expect(result.translation?.runs).toEqual([expect.objectContaining({ translated: 0, changed: 3 })]);
});

// --- the Translate dialog, for a project with no languages --------------------
//
// There Translate writes over the text itself. The dialog stays up while the
// free translator answers one text at a time, and the keyboard reaches the
// canvas behind it.

/** The same artboard with no languages. */
function projectWithoutLanguages() {
  const [one] = project();
  const { localization: _none, ...rest } = one;
  return [rest];
}

async function pickTarget(page: Page, dialog: Locator, language: string): Promise<void> {
  await dialog.locator('#language').click();
  await page.getByRole('option', { name: language, exact: true }).click();
}

const contentOf = (after: Board, id: string) => after.elements.find((el) => el.id === id)?.content;

for (const what of ['undo', 'delete-paste'] as const) {
  test(`the Translate dialog writes over the text as it is when the translator answers, after ${what === 'undo' ? 'an undo' : 'a deletion and a paste'}`, async ({ page }) => {
    await openProject(page, `proj_tr_inplace_${what}`, projectWithoutLanguages());
    await prepare(page);
    const held = await holdTranslations(page);

    const wrapper = page.locator('div.relative.mt-4').filter({ has: page.locator(`[data-artboard-dom-id="${BOARD}"]`) }).last();
    await wrapper.locator('button:has(svg.lucide-languages)').first().click();
    const dialog = page.getByRole('dialog').filter({ hasText: 'Translate Text' });
    await pickTarget(page, dialog, 'French');
    await dialog.getByRole('button', { name: 'Translate', exact: true }).click();
    await held.requested;
    await meddle(page, what, 'tools', dialog);
    held.release();
    await expect(dialog).toBeHidden({ timeout: 30_000 });

    const after = await board(page);
    expect(contentOf(after, 'headline')).toBe('Track every habit (fr)');
    if (what === 'undo') {
      // The undo stays, and the French for the reworded subtitle is not written over it.
      expect(contentOf(after, 'subtitle')).toBe(SUBTITLE);
      expect(contentOf(after, 'caption')).toBe('Get started (fr)');
    } else {
      expectDeletedAndPasted(after);
      expect(contentOf(after, 'subtitle')).toBe(`${EDITED_SUBTITLE} (fr)`);
    }
  });
}

test('Translate this text leaves a text that changed while the translator worked as it is', async ({ page }) => {
  await openProject(page, 'proj_tr_inplace_element', projectWithoutLanguages());
  const headline = page.locator('[data-element-id="headline"]');
  const box = (await headline.boundingBox())!;
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  const held = await holdTranslations(page);
  await page.getByRole('button', { name: 'Translate this text' }).click();
  const dialog = page.getByRole('dialog').filter({ hasText: 'Translate This Text' });
  await pickTarget(page, dialog, 'French');
  await dialog.getByRole('button', { name: 'Translate', exact: true }).click();
  await held.requested;
  // While the translator works the headline changes: here a design tool, in a
  // live session a collaborator.
  await callTool(page, 'update_element', { artboardId: BOARD, elementId: 'headline', content: 'Track each habit' });
  held.release();
  await expect(dialog).toBeHidden({ timeout: 30_000 });

  expect(contentOf(await board(page), 'headline')).toBe('Track each habit');
  await expect(page.getByText('The text was not translated', { exact: true })).toBeVisible();
});

test('a run whose project left the canvas while it waited writes nothing to either project', async ({ page }) => {
  await openProject(page, 'proj_tr_first');
  const held = await holdTranslations(page);

  const call = callTool(page, 'translate_locales', { locales: ['fr-FR'] });
  await held.requested;
  // The same design as another project: the same ids, so a write sent to the
  // wrong one would land.
  await loadProject(page, project(), 'proj_tr_second');
  held.release();
  await expect(call).rejects.toThrow(/Another project was opened while this call ran, so nothing was changed/);

  expect((await board(page)).localized).toBeUndefined();
  const first = (await readProjects(page)).find((row) => row.id === 'proj_tr_first');
  expect(first, 'the first project was saved').toBeTruthy();
  expect(JSON.stringify(first!.projectData)).not.toContain('(fr)');
});
