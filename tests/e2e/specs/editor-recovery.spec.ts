import type { Page } from '@playwright/test';
import { test, expect } from '../fixtures/test';
import { put, readAll, type StoredProject } from '../fixtures/db';

/**
 * What the editor does after its page died or threw (src/lib/editorRecovery.ts).
 *
 * A page that dies while a project opens used to open the same project again
 * on the reload, and die again: an iPhone went round three times before iOS
 * closed the app. And an error React could not draw past left Next.js's
 * "Application error: a client-side exception has occurred" on screen. Both
 * now start on a blank project, the one "Start with a blank canvas" makes,
 * and say what happened. So does a page that dies twice in a row with the
 * same project open.
 *
 * Toasts are matched on their exact words: Radix also reads each one out
 * through a live region whose text starts with "Notification", and a partial
 * match finds both.
 */

const board = (id: string, elements: unknown[] = []) => ({
  id,
  name: id,
  size: { width: 1290, height: 2796 },
  elements,
  backgroundColor: '#FFE9B0',
  zoom: 1,
  position: { x: 50, y: 50 },
});

/** A text layer whose words are an object, which React refuses to draw. */
const undrawable = {
  id: 'el_undrawable',
  type: 'text',
  name: 'Headline',
  position: { x: 60, y: 160 },
  size: { width: 1000, height: 150 },
  rotation: 0,
  scale: 1,
  content: { words: 'not a string' },
  fontSize: 30,
  color: '#23181B',
  fontFamily: 'Inter',
  fontWeight: '700',
  textAlign: 'center',
  lineHeight: 1.15,
};

async function seed(page: Page, id: string, name: string, boards: unknown[]): Promise<void> {
  await expect
    .poll(
      () =>
        page.evaluate(
          () =>
            new Promise<boolean>((resolve) => {
              const open = indexedDB.open('ProjectDatabase');
              open.onerror = () => resolve(false);
              open.onsuccess = () => {
                const has = open.result.objectStoreNames.contains('projects');
                open.result.close();
                resolve(has);
              };
            })
        ),
      { timeout: 30_000 }
    )
    .toBe(true);
  await put(page, 'projects', { id, name, timestamp: new Date('2026-12-14T10:00:00.000Z'), projectData: boards });
}

const projectInAddress = (page: Page) => new URL(page.url()).searchParams.get('projectId');
const exactly = (page: Page, words: string) => page.getByText(words, { exact: true });
/**
 * A page that is killed fires nothing on its way out, no visibilitychange and
 * no pagehide, so what it left in sessionStorage is there for the next page.
 * Listeners put in before the app's own, which stop the rest once the page is
 * marked as killed, stand in for that; the reload after it is what the desktop
 * and iOS shells do once the web content process is gone.
 */
async function letPagesBeKilled(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const swallow = (event: Event) => {
      if ((window as { __osgKilled?: boolean }).__osgKilled) event.stopImmediatePropagation();
    };
    window.addEventListener('pagehide', swallow, true);
    document.addEventListener('visibilitychange', swallow, true);
  });
}

async function killAndReload(page: Page): Promise<void> {
  await page.evaluate(() => {
    (window as { __osgKilled?: boolean }).__osgKilled = true;
  });
  await page.reload({ waitUntil: 'domcontentloaded' });
}
const tabNamed = (page: Page, name: string) => page.locator('[data-project-tabs]').getByRole('tab', { name });

async function storedNames(page: Page): Promise<string[]> {
  return (await readAll<StoredProject>(page, 'projects')).map((row) => row.name).sort();
}

test.describe('editor recovery', () => {
  test('a page that dies while a project opens starts on a blank project, not on that project again', async ({ app, page }) => {
    await app.goto('/');
    await seed(page, 'project_heavy', 'Ludo Night', [board('b1'), board('b2')]);
    await letPagesBeKilled(page);
    await app.goto('/?projectId=project_heavy');
    await expect(app.artboards).toHaveCount(2, { timeout: 45_000 });

    await killAndReload(page);

    await expect(exactly(page, 'The editor stopped while opening "Ludo Night"')).toBeVisible({ timeout: 45_000 });
    await expect(
      exactly(page, 'A blank project is open instead. "Ludo Night" is still in Recent projects, but it may need more memory than this device has.')
    ).toBeVisible();
    await expect(app.artboards).toHaveCount(1);
    await expect.poll(() => projectInAddress(page)).toMatch(/^project_\d+$/);
    await expect(tabNamed(page, 'Ludo Night')).toHaveCount(0);
    await expect(app.startDialog).toBeHidden();
    expect(await storedNames(page)).toEqual(['Blank Canvas Copy', 'Ludo Night']);
  });

  test('a page that dies twice in a row with a project open does not open it a third time', async ({ app, page }) => {
    // Two waits for the editor to finish opening, at 20 s each.
    test.setTimeout(240_000);
    await app.goto('/');
    await seed(page, 'project_slow', 'Slow Burn', [board('b1'), board('b2')]);
    await letPagesBeKilled(page);
    const opened = async () => {
      await expect(app.artboards).toHaveCount(2, { timeout: 45_000 });
      // Done opening: the editor drops its mark once the pictures have had time to draw.
      await expect
        .poll(() => page.evaluate(() => sessionStorage.getItem('open-screenshot-generator.opening')), { timeout: 40_000 })
        .toBeNull();
    };
    await app.goto('/?projectId=project_slow');
    await opened();

    // The first death after it opened: the project opens again, as it always did.
    await killAndReload(page);
    await app.waitForBoot();
    await opened();
    expect(projectInAddress(page)).toBe('project_slow');
    await expect(page.getByText(/The editor stopped/)).toHaveCount(0);

    // The second in a row: it does not.
    await killAndReload(page);
    await expect(exactly(page, 'The editor stopped twice with "Slow Burn" open')).toBeVisible({ timeout: 45_000 });
    await expect(app.artboards).toHaveCount(1);
    expect(projectInAddress(page)).toMatch(/^project_\d+$/);
    await expect(tabNamed(page, 'Slow Burn')).toHaveCount(0);
    expect(await storedNames(page)).toEqual(['Blank Canvas Copy', 'Slow Burn']);
  });

  test('a reload the user asks for opens the same project again', async ({ app, page }) => {
    await app.goto('/');
    await seed(page, 'project_calm', 'Calm Notes', [board('b1'), board('b2')]);
    await app.goto('/?projectId=project_calm');
    await expect(app.artboards).toHaveCount(2, { timeout: 45_000 });

    await page.reload({ waitUntil: 'domcontentloaded' });
    await app.waitForBoot();
    await expect(app.artboards).toHaveCount(2, { timeout: 45_000 });
    expect(projectInAddress(page)).toBe('project_calm');
    await expect(page.getByText(/The editor stopped|started over/)).toHaveCount(0);
    expect(await storedNames(page)).toEqual(['Calm Notes']);
  });

  test('an error the editor cannot draw past starts a blank project instead of the Application error page', async ({ app, page }) => {
    await app.goto('/');
    await seed(page, 'project_broken', 'Broken Board', [board('b1', [undrawable])]);
    await page.goto('/?projectId=project_broken', { waitUntil: 'domcontentloaded' });

    await expect(exactly(page, 'The editor hit an error and started over')).toBeVisible({ timeout: 45_000 });
    await expect(exactly(page, 'A blank project is open instead. "Broken Board" is still in Recent projects.')).toBeVisible();
    await expect(page.getByText(/Application error/)).toHaveCount(0);
    await expect(app.artboards).toHaveCount(1);
    expect(projectInAddress(page)).toMatch(/^project_\d+$/);
    await expect(tabNamed(page, 'Broken Board')).toHaveCount(0);
    expect(await storedNames(page)).toEqual(['Blank Canvas Copy', 'Broken Board']);
  });

  test('errors that keep coming stop the restarts, and Try again starts clean', async ({ app, page }) => {
    await app.goto('/');
    await seed(page, 'project_broken', 'Broken Board', [board('b1', [undrawable])]);
    // Two restarts in the last minute already.
    await page.evaluate(() =>
      sessionStorage.setItem(
        'open-screenshot-generator.recovery-restarts',
        JSON.stringify([Date.now() - 20_000, Date.now() - 10_000])
      )
    );
    await page.goto('/?projectId=project_broken', { waitUntil: 'domcontentloaded' });

    const stuck = page.getByRole('alert').filter({ hasText: 'The editor keeps stopping' });
    await expect(stuck).toBeVisible({ timeout: 45_000 });
    await expect(stuck).toContainText('Your projects are still saved on this device.');
    await expect(page.getByText(/Application error/)).toHaveCount(0);
    expect(projectInAddress(page)).toBe('project_broken');

    await stuck.getByRole('button', { name: 'Try again', exact: true }).click();
    await app.waitForBoot();
    await expect(app.startDialog).toBeVisible();
    expect(projectInAddress(page)).toBeNull();
    expect(await page.evaluate(() => sessionStorage.getItem('open-screenshot-generator.recovery-restarts'))).toBeNull();
  });
});
