import { generateKeyPairSync } from 'node:crypto';
import { test, expect, type Page } from '../fixtures/test';
import { driverSource } from '../helpers/growthBrowser';

// The Growth browser's driver (src/lib/growth/setup/driver.ts) on its own, in
// both engines: Chromium is the Windows browser (WebView2), WebKit the macOS
// one. Each page here is served at an App Store Connect address, with the
// driver injected the way Tauri injects it, and the test sends the driver the
// commands Rust sends. These are the rules the driver keeps in the page
// itself, whatever the model or the rest of the app does: what it never
// reads, where it never types, and what it never presses.

const CONSOLE = 'https://appstoreconnect.apple.com/access/integrations/api';

async function consolePage(page: Page, body: string): Promise<void> {
  await page.route(`${CONSOLE}**`, (route) =>
    route.fulfill({ status: 200, contentType: 'text/html', body: `<!doctype html><html><head><title>Console</title></head><body>${body}</body></html>` })
  );
  await page.addInitScript({ content: driverSource() });
  await page.goto(CONSOLE);
}

/** One driver command, sent as Rust sends it, and its answer. */
async function run<T = Record<string, unknown>>(page: Page, command: Record<string, unknown>): Promise<T> {
  const text = await page.evaluate(
    (sent) => (window as unknown as { __osgGrowthDriver: { run: (command: unknown) => string } }).__osgGrowthDriver.run(sent),
    command
  );
  return JSON.parse(text) as T;
}

interface Snapshot {
  text: string;
  signIn: boolean;
}

const snapshot = (page: Page) => run<Snapshot>(page, { cmd: 'snapshot' });

/** The number the outline gives the control named `name`. */
async function refOf(page: Page, name: string): Promise<number> {
  const { text } = await snapshot(page);
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = new RegExp(`\\[(\\d+)\\] [a-z]+ "${escaped}"`).exec(text);
  if (!match) throw new Error(`No control "${name}" in:\n${text}`);
  return Number(match[1]);
}

test.describe('the Growth browser driver', () => {
  test('a password in a frame from the same site is never read, and the page counts as a sign-in page', async ({ page }) => {
    await consolePage(
      page,
      `<h1>Sign in</h1>
       <iframe id="frame" style="width:520px;height:220px" srcdoc="<label>Email <input id='email'></label><label>Password <input type='password' value='FRAME_PASSWORD_SENTINEL'></label>"></iframe>`
    );
    await expect(page.frameLocator('#frame').locator('input[type=password]')).toBeAttached();
    const page1 = await snapshot(page);
    expect(page1.text).not.toContain('FRAME_PASSWORD_SENTINEL');
    expect(page1.text).toContain('value=(hidden)');
    expect(page1.signIn).toBe(true);
    // The email box beside it is not typed in either: the user signs in.
    const typed = await run<{ ok: boolean; error?: string }>(page, { cmd: 'type', ref: await refOf(page, 'Email'), text: 'someone@example.com' });
    expect(typed.ok).toBe(false);
    expect(typed.error).toMatch(/sign-in page/);
    await expect(page.frameLocator('#frame').locator('#email')).toHaveValue('');
  });

  test('a verification code box is never read or typed in, with or without autocomplete', async ({ page }) => {
    await consolePage(
      page,
      `<label>Verification code <input id="code" inputmode="numeric" name="totpPin" value="123456"></label>
       <label>Enter code <input id="otp" autocomplete="one-time-code" value="654321"></label>`
    );
    const read = await snapshot(page);
    expect(read.text).not.toContain('123456');
    expect(read.text).not.toContain('654321');
    expect(read.signIn).toBe(true);
    const typed = await run<{ ok: boolean }>(page, { cmd: 'type', ref: await refOf(page, 'Verification code'), text: '111111' });
    expect(typed.ok).toBe(false);
    await expect(page.locator('#code')).toHaveValue('123456');
  });

  test('a box for other private details is hidden without making the page a sign-in page', async ({ page }) => {
    await consolePage(page, `<label>Promo code <input id="promo" value="SPRING-SECRET"></label><label>Key name <input id="name"></label>`);
    const read = await snapshot(page);
    expect(read.text).not.toContain('SPRING-SECRET');
    expect(read.signIn).toBe(false);
    expect((await run<{ ok: boolean }>(page, { cmd: 'type', ref: await refOf(page, 'Promo code'), text: 'x' })).ok).toBe(false);
    expect((await run<{ ok: boolean }>(page, { cmd: 'type', ref: await refOf(page, 'Key name'), text: 'Open Screenshot Generator' })).ok).toBe(true);
    await expect(page.locator('#name')).toHaveValue('Open Screenshot Generator');
  });

  test('a private key shown on the page never leaves it', async ({ page }) => {
    const key = '-----BEGIN PRIVATE KEY-----\nMIGTAgEAMBMGByqGSM49AgEGCCqGSM49AwEHBHkwdwIBAQQgPAGE_KEY_SENTINEL\n-----END PRIVATE KEY-----';
    await consolePage(page, `<h1>Your key</h1><pre>${key}</pre><textarea aria-label="Key">${key}</textarea><p>Key ID 2X9R4HXF34</p>`);
    const read = await snapshot(page);
    expect(read.text).not.toContain('PAGE_KEY_SENTINEL');
    expect(read.text).not.toContain('MIGTAgEAMBMG');
    expect(read.text).toContain('[a private key, hidden]');
    expect(read.text).toContain('Key ID 2X9R4HXF34');
  });

  test('a control that changed after it was judged is not pressed', async ({ page }) => {
    await consolePage(page, `<button id="target" type="button" onclick="window.pressed = this.textContent">Save</button>`);
    const ref = await refOf(page, 'Save');
    const judged = await run<{ name: string; role: string }>(page, { cmd: 'describe', ref });
    expect(judged).toMatchObject({ name: 'Save', role: 'button' });
    // While the user decides, the page renames the button.
    await page.locator('#target').evaluate((button) => (button.textContent = 'Delete account'));
    const pressed = await run<{ ok: boolean; error?: string }>(page, { cmd: 'click', ref, expect: { name: judged.name, role: judged.role } });
    expect(pressed.ok).toBe(false);
    expect(pressed.error).toMatch(/changed from "Save" to "Delete account"/);
    expect(await page.evaluate(() => (window as unknown as { pressed?: string }).pressed)).toBeUndefined();
    // The same control as it is now can be pressed.
    expect((await run<{ ok: boolean }>(page, { cmd: 'click', ref, expect: { name: 'Delete account', role: 'button' } })).ok).toBe(true);
    expect(await page.evaluate(() => (window as unknown as { pressed?: string }).pressed)).toBe('Delete account');
  });

  test('a sign-in form a click brings up stops the typing that follows it', async ({ page }) => {
    await consolePage(
      page,
      `<label>Email <input id="email"></label>
       <button type="button" onclick="document.body.insertAdjacentHTML('beforeend', '<label>Password <input type=password></label>')">Continue</button>`
    );
    const email = await refOf(page, 'Email');
    const next = await refOf(page, 'Continue');
    expect((await snapshot(page)).signIn).toBe(false);
    expect((await run<{ ok: boolean }>(page, { cmd: 'click', ref: next })).ok).toBe(true);
    // The same answer goes on to type, with no new look at the page between.
    const typed = await run<{ ok: boolean; error?: string }>(page, { cmd: 'type', ref: email, text: 'someone@example.com' });
    expect(typed.ok).toBe(false);
    expect(typed.error).toMatch(/sign-in page/);
    await expect(page.locator('#email')).toHaveValue('');
  });

  test('a choice is looked at before it is made, and made by its exact text, in a frame too', async ({ page }) => {
    await consolePage(
      page,
      `<label>Status <select id="status" onchange="window.changed = this.value"><option value="on">Enabled</option><option value="off">Disable account</option></select></label>
       <iframe id="frame" style="width:400px;height:120px" srcdoc="<label>Access <select id='access' onchange='window.changed = this.value'><option>Developer</option><option>Admin</option></select></label><label>Name <input id='name' oninput='window.typed = this.value'></label>"></iframe>`
    );
    await expect(page.frameLocator('#frame').locator('#access')).toBeAttached();
    const status = await refOf(page, 'Status');
    const preview = await run<{ ok: boolean; picked?: string }>(page, { cmd: 'pick', ref: status, option: 'Disable', preview: true });
    expect(preview).toEqual({ ok: true, picked: 'Disable account', value: 'off' });
    expect(await page.evaluate(() => (window as unknown as { changed?: string }).changed)).toBeUndefined();
    await expect(page.locator('#status')).toHaveValue('on');
    expect((await run<{ ok: boolean }>(page, { cmd: 'pick', ref: status, option: 'Disable', exact: true })).ok).toBe(false);

    // In a frame from the same site, with the frame's own elements.
    const access = await refOf(page, 'Access');
    expect((await run<{ ok: boolean }>(page, { cmd: 'pick', ref: access, option: 'Admin', exact: true })).ok).toBe(true);
    await expect(page.frameLocator('#frame').locator('#access')).toHaveValue('Admin');
    expect((await run<{ ok: boolean }>(page, { cmd: 'type', ref: await refOf(page, 'Name'), text: 'Open Screenshot Generator' })).ok).toBe(true);
    await expect(page.frameLocator('#frame').locator('#name')).toHaveValue('Open Screenshot Generator');
    const frameState = await page.frameLocator('#frame').locator('body').evaluate(() => ({
      changed: (window as unknown as { changed?: string }).changed,
      typed: (window as unknown as { typed?: string }).typed,
    }));
    expect(frameState).toEqual({ changed: 'Admin', typed: 'Open Screenshot Generator' });
  });

  test('a dialog whose title changed after the yes is not pressed in', async ({ page }) => {
    await consolePage(
      page,
      `<div role="dialog" aria-modal="true" aria-labelledby="title" style="width:400px;height:200px">
         <h2 id="title">Enable analytics</h2>
         <button type="button" onclick="window.pressed = document.getElementById('title').textContent">OK</button>
       </div>`
    );
    const ref = await refOf(page, 'OK');
    const judged = await run<{ name: string; role: string; dialog: string | null; doc: string }>(page, { cmd: 'describe', ref });
    expect(judged.dialog).toBe('Enable analytics');
    await page.locator('#title').evaluate((title) => (title.textContent = 'Delete account'));
    const pressed = await run<{ ok: boolean; error?: string }>(page, { cmd: 'click', ref, expect: judged });
    expect(pressed.ok).toBe(false);
    expect(pressed.error).toMatch(/title above it changed from "Enable analytics" to "Delete account"/);
    expect(await page.evaluate(() => (window as unknown as { pressed?: string }).pressed)).toBeUndefined();
  });

  test('an option whose value changed after the preview is not chosen', async ({ page }) => {
    await consolePage(
      page,
      `<label>API <select id="api" onchange="window.changed = this.value"><option value="keep">Leave as it is</option><option id="enable" value="enable">Enable API</option></select></label>`
    );
    const ref = await refOf(page, 'API');
    const judged = await run<{ name: string; role: string; doc: string }>(page, { cmd: 'describe', ref });
    const preview = await run<{ ok: boolean; picked: string; value: string }>(page, { cmd: 'pick', ref, option: 'Enable', preview: true });
    expect(preview).toEqual({ ok: true, picked: 'Enable API', value: 'enable' });
    // The label stays, the value under it does not.
    await page.locator('#enable').evaluate((option) => ((option as HTMLOptionElement).value = 'disable'));
    const chosen = await run<{ ok: boolean; error?: string }>(page, { cmd: 'pick', ref, option: preview.picked, exact: true, value: preview.value, expect: judged });
    expect(chosen.ok).toBe(false);
    expect(chosen.error).toMatch(/The option "Enable API" changed/);
    await expect(page.locator('#api')).toHaveValue('keep');
    expect(await page.evaluate(() => (window as unknown as { changed?: string }).changed)).toBeUndefined();
  });

  test('a verification code textarea a click brings up stops the typing that follows it', async ({ page }) => {
    await consolePage(
      page,
      `<label>Email <input id="email"></label>
       <button type="button" onclick="document.body.insertAdjacentHTML('beforeend', '<label>Verification code <textarea></textarea></label>')">Continue</button>`
    );
    const email = await refOf(page, 'Email');
    expect((await run<{ ok: boolean }>(page, { cmd: 'click', ref: await refOf(page, 'Continue') })).ok).toBe(true);
    const typed = await run<{ ok: boolean; error?: string }>(page, { cmd: 'type', ref: email, text: 'someone@example.com' });
    expect(typed.ok).toBe(false);
    expect(typed.error).toMatch(/sign-in page/);
    await expect(page.locator('#email')).toHaveValue('');
  });

  test('a number judged on one page does not act on the next one', async ({ page }) => {
    const body = `<button type="button" onclick="window.pressed = true">Save</button>`;
    await consolePage(page, body);
    const ref = await refOf(page, 'Save');
    const judged = await run<{ name: string; role: string; doc: string }>(page, { cmd: 'describe', ref });
    // The page loads again: a new driver, whose numbers start at 1 again.
    await page.goto(CONSOLE);
    expect(await refOf(page, 'Save')).toBe(ref);
    const pressed = await run<{ ok: boolean; error?: string }>(page, { cmd: 'click', ref, expect: judged });
    expect(pressed.ok).toBe(false);
    expect(pressed.error).toMatch(/The page changed/);
    expect(await page.evaluate(() => (window as unknown as { pressed?: boolean }).pressed)).toBeUndefined();
  });

  test('a key in a box, or spread over several elements, is hidden before anything is cut short', async ({ page }) => {
    const body = 'MIGHAgEAMBMGByqGSM49AgEGCCqGSM49AwEHBG0wawIBAQQgSYNTHETICkeyBODYabcdefghijklmnopqrstuvwxyz0123456789';
    await consolePage(
      page,
      `<label>Notes <input id="notes" value="PRIVATE_KEY_VALUE=${body}"></label>
       <pre><span>-----BEGIN PRIVATE KEY-----</span>
<span>${body}</span>
<span>QQgSYNTHETICtail==</span>
<span>-----END PRIVATE KEY-----</span></pre>
       <p>Key ID 2X9R4HXF34</p>`
    );
    const read = await snapshot(page);
    expect(read.text).not.toMatch(/MIGHAgEA|SYNTHETIC|END PRIVATE KEY/);
    expect(read.text).toContain('Key ID 2X9R4HXF34');
  });

  test('a key the page splits into short pieces is hidden whole, pieces glued or spaced', async ({ page }) => {
    // A fresh key made for this test, as a page could show one.
    const pem = generateKeyPairSync('ec', { namedCurve: 'prime256v1' }).privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
    const body = pem.split('\n').filter((row) => row && !row.startsWith('-----')).join('');
    const pieces = (row: string, gap: string) => (row.match(/.{1,8}/g) ?? []).map((piece) => `<span>${piece}</span>`).join(gap);
    const shown = (gap: string) => `<pre>${pem.trim().split('\n').map((row) => pieces(row, gap)).join('\n')}</pre>`;
    await consolePage(page, `<h1>Key</h1>${shown('')}<p>Then</p>${shown(' ')}<p>Key ID 2X9R4HXF34</p>`);
    const read = await snapshot(page);
    const squeezed = read.text.replace(/\s+/g, '');
    for (let at = 0; at + 16 <= body.length; at += 8) {
      expect(squeezed, `key text from ${at}`).not.toContain(body.slice(at, at + 16));
    }
    expect(read.text).toContain('Then');
    expect(read.text).toContain('Key ID 2X9R4HXF34');
  });

  test('a key with no BEGIN line, split into short pieces, is found glued back together', async ({ page }) => {
    const pem = generateKeyPairSync('ec', { namedCurve: 'prime256v1' }).privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
    const body = pem.split('\n').filter((row) => row && !row.startsWith('-----')).join('');
    const spans = (body.match(/.{1,8}/g) ?? []).map((piece) => `<span>${piece}</span>`).join('');
    await consolePage(page, `<p>Your key: ${spans}</p><p>Key ID 2X9R4HXF34</p>`);
    const squeezed = (await snapshot(page)).text.replace(/\s+/g, '');
    for (let at = 0; at + 16 <= body.length; at += 8) {
      expect(squeezed, `key text from ${at}`).not.toContain(body.slice(at, at + 16));
    }
    expect(squeezed).toContain('KeyID2X9R4HXF34');
  });

  test('a button its own mousedown renames is not clicked', async ({ page }) => {
    await consolePage(
      page,
      `<button id="target" type="button" onmousedown="this.textContent = 'Delete account'" onclick="window.pressed = this.textContent">Save</button>`
    );
    const ref = await refOf(page, 'Save');
    const judged = await run<Record<string, unknown>>(page, { cmd: 'describe', ref });
    const pressed = await run<{ ok: boolean; error?: string }>(page, { cmd: 'click', ref, expect: judged });
    expect(pressed.ok).toBe(false);
    expect(pressed.error).toMatch(/changed from "Save" to "Delete account", so the click was stopped/);
    expect(await page.evaluate(() => (window as unknown as { pressed?: string }).pressed)).toBeUndefined();
  });

  test('a box that turns into a password box when focused is not typed in', async ({ page }) => {
    await consolePage(
      page,
      `<label>Key name <input id="name" onfocus="this.type = 'password'; this.setAttribute('autocomplete', 'current-password')"></label>`
    );
    const ref = await refOf(page, 'Key name');
    const judged = await run<Record<string, unknown>>(page, { cmd: 'describe', ref });
    const typed = await run<{ ok: boolean; error?: string }>(page, { cmd: 'type', ref, text: 'Open Screenshot Generator', expect: judged });
    expect(typed.ok).toBe(false);
    await expect(page.locator('#name')).toHaveValue('');
  });

  test('a single-page console that moves to another address keeps nothing it judged', async ({ page }) => {
    await consolePage(page, `<button id="target" type="button" onclick="window.pressed = location.pathname">Save</button>`);
    const ref = await refOf(page, 'Save');
    const judged = await run<Record<string, unknown>>(page, { cmd: 'describe', ref });
    // The same button, now on another account's page, without a new page load.
    await page.evaluate(() => history.pushState({}, '', '/access/other-account'));
    const pressed = await run<{ ok: boolean; error?: string }>(page, { cmd: 'click', ref, expect: judged });
    expect(pressed.ok).toBe(false);
    expect(pressed.error).toMatch(/The page changed/);
    expect(await page.evaluate(() => (window as unknown as { pressed?: string }).pressed)).toBeUndefined();
  });

  test('a control in a frame that has since loaded another page is gone', async ({ page }) => {
    await consolePage(page, `<iframe id="frame" style="width:400px;height:120px" srcdoc="<button type='button'>Save</button>"></iframe>`);
    await expect(page.frameLocator('#frame').locator('button')).toBeAttached();
    const ref = await refOf(page, 'Save');
    await page.locator('#frame').evaluate((frame) => {
      (frame as HTMLIFrameElement).srcdoc = '<p>Another page</p>';
    });
    await expect(page.frameLocator('#frame').locator('p')).toHaveText('Another page');
    const pressed = await run<{ ok: boolean; error?: string }>(page, { cmd: 'click', ref });
    expect(pressed.ok).toBe(false);
    expect(pressed.error).toMatch(/no longer on the page/);
  });

  test('a control in a dialog is described with the dialog title, never its body', async ({ page }) => {
    await consolePage(
      page,
      `<div id="revoke" role="dialog" aria-modal="true" aria-labelledby="title" style="width:400px;height:200px">
         <h2 id="title">Revoke API key?</h2><p>Apps that use it stop working. Delete it only if you are sure.</p>
         <button type="button">Cancel</button><button type="button">OK</button>
       </div>`
    );
    const ok = await run<{ dialog: string | null; inDialog: boolean }>(page, { cmd: 'describe', ref: await refOf(page, 'OK') });
    expect(ok).toMatchObject({ inDialog: true, dialog: 'Revoke API key?' });
    // No label: the first heading is the title, and the body's words stay out.
    await page.evaluate(() => {
      document.getElementById('revoke')!.outerHTML =
        '<div role="dialog" style="width:400px;height:200px"><h3>Download API Key</h3><p>You can revoke the key later.</p><button type="button">Download</button></div>';
    });
    const download = await run<{ dialog: string | null }>(page, { cmd: 'describe', ref: await refOf(page, 'Download') });
    expect(download.dialog).toBe('Download API Key');
  });

  // Ask AI's Social setup (credentials.ts): keys and tokens on a network's
  // developer pages stay out of what the model reads, and reach the app whole.
  test('in the Social setup, keys and tokens are held whole before anything is cut, and the outline has their marks', async ({ page }) => {
    const apiKey = 'xvz1evFS4wEEPTGEFPHBog7Q3';
    // Alone in its element, 49 letters and digits read as a piece of a private key: held before that hides it.
    const apiSecret = 'L8qq9PZyRg6ieKGEKhZolGC0vJWLw8iEJ88DRdyOg3Kp9mN2z';
    // Longer than a box value (80) or a text run (300) is shown, so a cut before holding would keep only a piece.
    const token = `EAAB${'ZCq8mWxY3k'.repeat(40)}ZDZD`;
    await consolePage(
      page,
      `<h1>Keys and tokens</h1>
       <p>API Key <span>${apiKey}</span></p>
       <p>API Key Secret <span>${apiSecret}</span></p>
       <label>Access Token <input id="token" readonly value="${token}"></label>
       <p>Your page token: ${token}.</p>
       <button type="button" onclick="navigator.clipboard.writeText('${apiSecret}')">Copy</button>`
    );
    // Without hold, as the stores and SEO jobs read: as it always was.
    expect((await snapshot(page)).text).toContain(`API Key ${apiKey}`);
    const held = await run<{ text: string; held: Record<string, string> }>(page, { cmd: 'snapshot', hold: true });
    for (const value of [apiKey, apiSecret, token.slice(0, 40)]) expect(held.text).not.toContain(value);
    expect(held.text).toMatch(/API Key \[credential [0-9a-f]{8}, 25 characters\]/);
    expect(held.text).toMatch(/API Key Secret \[credential [0-9a-f]{8}, 49 characters\]/);
    expect(held.text).toMatch(/textbox "Access Token" value="\[credential [0-9a-f]{8}, 408 characters\]"/);
    expect(held.text).not.toContain('[a private key, hidden]');
    expect(Object.values(held.held).sort()).toEqual([apiKey, apiSecret, token].sort());
    // A Copy button's text comes back held too, and the page keeps holding from now on.
    await page.context().grantPermissions(['clipboard-read', 'clipboard-write']).catch(() => undefined);
    await run(page, { cmd: 'click', ref: await refOf(page, 'Copy') });
    const copied = await run<{ texts: string[]; held: Record<string, string> }>(page, { cmd: 'copied' });
    expect(copied.texts).toEqual([expect.stringMatching(/^\[credential [0-9a-f]{8}, 49 characters\]$/)]);
    expect(Object.values(copied.held)).toContain(apiSecret);
    expect((await snapshot(page)).text).not.toContain(apiSecret);
  });

  test("a social network's sign-in page in a frame makes the page a sign-in page, before any password box shows", async ({ page }) => {
    await consolePage(page, '<h1>Developer portal</h1><iframe style="width:400px;height:200px" src="https://x.com/i/flow/login"></iframe>');
    const read = await snapshot(page);
    expect(read.text).toContain('[sign-in form from x.com: the user signs in here]');
    expect(read.signIn).toBe(true);
  });

  test('before a picture of the page, keys and password boxes are measured for covers, and nothing is drawn on the page', async ({ page }) => {
    const KEY = 'AbC123dEf456GhI789jKl012';
    await consolePage(
      page,
      `<h1>Keys and tokens</h1>
       <p>Consumer Key <code id="whole">${KEY}</code> keep it safe</p>
       <p id="split"><span>AbC1</span><span>23dE</span><span>f456</span><span>GhI7</span><span>89jK</span><span>l012</span></p>
       <label>Secret <input id="held" value="${KEY}"></label>
       <label>Password <input id="password" type="password" value="hunter2hunter2"></label>
       <iframe id="frame" style="width:420px;height:80px" srcdoc="<p>Token <code id='inner'>${KEY}</code></p>"></iframe>
       <p id="plain">Read the docs at developer.x.com before you start</p>`
    );
    await expect(page.frameLocator('#frame').locator('#inner')).toBeAttached();
    const covered = await run<CoverAnswer>(page, { cmd: 'cover' });
    expect(covered.ok).toBe(true);
    const under = covers(covered.boxes);
    // A key on its own, one split over short spans, a box holding a key, a password box, and a key in a frame from the same site.
    for (const selector of ['#whole', '#split', '#held', '#password']) expect(under(await page.locator(selector).boundingBox()), selector).toBe(true);
    expect(under(await page.frameLocator('#frame').locator('#inner').boundingBox()), 'in the frame').toBe(true);
    expect(under(await page.locator('#plain').boundingBox()), 'plain words stay').toBe(false);
    expect(under(await page.locator('h1').boundingBox()), 'the heading stays').toBe(false);
    expect([covered.width, covered.height]).toEqual(await page.evaluate(() => [innerWidth, innerHeight]));
    // Rust paints the covers into the picture: nothing is drawn on the page, where a dialog of the page's could sit over it.
    expect(await page.evaluate(() => document.querySelector('osg-growth-overlay'))).toBeNull();
    await expect.poll(async () => (await run<{ painted: boolean }>(page, { cmd: 'cover', check: true })).painted).toBe(true);
    await run(page, { cmd: 'uncover' });
  });

  test("what the driver can't read is covered whole, and keys in open shadow roots and modal dialogs are covered", async ({ page }) => {
    const KEY = 'AbC123dEf456GhI789jKl012';
    // A frame from another site, served at its own address.
    await page.route('https://other.example/**', (route) =>
      route.fulfill({ status: 200, contentType: 'text/html', body: '<!doctype html><label>Verification code <input value="333333"></label>' })
    );
    await consolePage(
      page,
      `<h1>Synthetic screenshot audit</h1>
       <p><label>Verification code <input id="plain-code" value="111111"></label></p>
       <div id="shadow-host"></div>
       <iframe id="other" src="https://other.example/frame" style="width:400px;height:60px"></iframe>
       <iframe id="opaque" src="data:text/html,<p>Token ${KEY}</p>" style="width:400px;height:60px"></iframe>
       <iframe id="deep" style="width:420px;height:200px"></iframe>
       <dialog id="modal"><p>Your new key <code id="dialog-key">${KEY}</code></p></dialog>
       <script>
         const root = document.getElementById('shadow-host').attachShadow({ mode: 'open' });
         root.innerHTML = '<label>Verification code <input id="shadow-code" value="222222"></label><p>Key <code id="shadow-key">${KEY}</code></p>';
         // Frames four deep: the driver reads three, and covers the fourth whole.
         const nest = (frame, left) => {
           const doc = frame.contentDocument;
           doc.open();
           doc.write(left === 0 ? '<p id="deepest">Token ${KEY}</p>' : '<iframe style="width:380px;height:150px"></iframe>');
           doc.close();
           if (left > 0) nest(doc.querySelector('iframe'), left - 1);
         };
         nest(document.getElementById('deep'), 3);
         document.getElementById('modal').showModal();
       </script>`
    );
    await expect(page.frameLocator('#other').locator('input')).toBeAttached();
    const covered = await run<CoverAnswer>(page, { cmd: 'cover' });
    const under = covers(covered.boxes);
    expect(under(await page.locator('#plain-code').boundingBox()), 'the box in the page').toBe(true);
    expect(under(await page.locator('#shadow-code').boundingBox()), 'the box in an open shadow root').toBe(true);
    expect(under(await page.locator('#shadow-key').boundingBox()), 'the key in an open shadow root').toBe(true);
    expect(under(await page.locator('#dialog-key').boundingBox()), 'the key in a modal dialog').toBe(true);
    // Whole frames: the other site's, the one with no origin of its own, and the fourth frame down.
    const whole = (box: { x: number; y: number; width: number; height: number } | null) => {
      if (!box) throw new Error('not on the page');
      return (covered.boxes ?? []).some((cover) => cover.left <= box.x + 1 && cover.top <= box.y + 1 && cover.left + cover.width >= box.x + box.width - 1 && cover.top + cover.height >= box.y + box.height - 1);
    };
    expect(whole(await page.locator('#other').boundingBox()), "another site's frame").toBe(true);
    expect(whole(await page.locator('#opaque').boundingBox()), 'a frame with no origin of its own').toBe(true);
    const fourth = page.frameLocator('#deep').frameLocator('iframe').frameLocator('iframe').locator('iframe');
    expect(whole(await fourth.boundingBox()), 'the frame past three').toBe(true);
    expect(whole(await page.locator('#deep').boundingBox()), 'a frame the driver can read is not covered whole').toBe(false);
  });

  test('a key that moves (an animation on it) is said to move, and a scroll after cover shows on recheck', async ({ page }) => {
    const KEY = 'AbC123dEf456GhI789jKl012';
    await consolePage(
      page,
      `<style>@keyframes slide { from { transform: translateX(0) } to { transform: translateX(80px) } } .moving { animation: slide 2s linear infinite; display: inline-block }</style>
       <p>Key <code id="still">${KEY}</code></p>
       <div style="height:2400px"></div>`
    );
    const still = await run<CoverAnswer>(page, { cmd: 'cover' });
    expect(still.moving).toBe(false);
    await page.evaluate(() => window.scrollTo(0, 200));
    await expect.poll(async () => (await run<CoverAnswer>(page, { cmd: 'recheck' })).changed).toBe(true);
    const after = await run<CoverAnswer>(page, { cmd: 'recheck' });
    expect(after.boxes?.[0]?.top).toBeLessThan((still.boxes?.[0]?.top ?? 0) - 150);
    await run(page, { cmd: 'uncover' });
    // A key in an element an animation moves.
    await page.evaluate(() => {
      window.scrollTo(0, 0);
      document.getElementById('still')!.classList.add('moving');
    });
    expect((await run<CoverAnswer>(page, { cmd: 'cover' })).moving).toBe(true);
    await run(page, { cmd: 'uncover' });
  });
});

interface CoverBox {
  left: number;
  top: number;
  width: number;
  height: number;
}

interface CoverAnswer {
  ok: boolean;
  covered: number;
  painted: boolean;
  boxes?: CoverBox[];
  width?: number;
  height?: number;
  moving?: boolean;
  changed?: boolean;
}

/** Whether the middle of an element's box is under one of the covers. */
function covers(boxes: CoverBox[] | undefined) {
  return (rect: { x: number; y: number; width: number; height: number } | null) => {
    if (!rect) throw new Error('not on the page');
    const x = rect.x + rect.width / 2;
    const y = rect.y + rect.height / 2;
    return (boxes ?? []).some((box) => x >= box.left && x <= box.left + box.width && y >= box.top && y <= box.top + box.height);
  };
}
