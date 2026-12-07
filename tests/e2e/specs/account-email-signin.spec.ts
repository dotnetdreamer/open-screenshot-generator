// Sign in with an emailed code (account/SignInScreen.tsx and
// src/lib/discover/session.ts), against a fake community box.
//
// The email door only exists in a build with NEXT_PUBLIC_DISCOVER_URL, and
// CI's e2e run does not set it. So each test first checks that the app asked
// the fake box which doors it has open, and skips when it never asked: that
// build has no box. The real routes are in infra/vps/pb-hooks/045_email_auth.pb.js.
import type { Locator, Page, Route } from '@playwright/test';
import { test as base, expect } from '../fixtures/test';
import { Editor } from '../helpers/editor';

interface BoxCall {
  method: string;
  path: string;
  /** The query string, `?` included, or ''. */
  query: string;
  body: unknown;
  auth: string | null;
}

interface Answer {
  status: number;
  body: unknown;
  /** Drop the connection instead of answering, as a request lost on the way would. */
  drop?: boolean;
}

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, PATCH, DELETE, OPTIONS',
  'Access-Control-Allow-Headers': 'Authorization, Content-Type',
};

/** Stands in for the box's /api/openscreengen routes and records what reached them. */
class FakeBox {
  readonly calls: BoxCall[] = [];
  private readonly queued = new Map<string, Answer[]>();
  private readonly held = new Map<string, Promise<void>>();
  /** Set once the box has answered which doors are open. */
  methodsAnswered = false;
  /** What /auth/methods says about the email door, read at each answer. */
  emailDoor: boolean;
  /** Seconds until a door shut by a mail outage opens again, or null. */
  emailRetryAfter: number | null = null;
  /** /auth/methods cannot be reached: each request to it fails as a dropped connection. */
  methodsOutOfReach = false;

  constructor(email: boolean) {
    this.emailDoor = email;
  }

  /** Holds every request to `METHOD /path` until the returned function is called. */
  hold(key: string): () => void {
    let release = () => {};
    this.held.set(key, new Promise<void>((resolve) => {
      release = resolve;
    }));
    return () => {
      this.held.delete(key);
      release();
    };
  }

  /** Answers for the next requests to `METHOD /path`, in order. The last one repeats. */
  answer(key: string, ...answers: Answer[]): void {
    this.queued.set(key, answers);
  }

  callsTo(key: string): BoxCall[] {
    return this.calls.filter((call) => `${call.method} ${call.path}` === key);
  }

  async handle(route: Route): Promise<void> {
    const request = route.request();
    if (request.method() === 'OPTIONS') {
      await route.fulfill({ status: 204, headers: CORS });
      return;
    }
    let body: unknown = null;
    try {
      body = request.postDataJSON();
    } catch {
      body = request.postData();
    }
    const call: BoxCall = {
      method: request.method(),
      path: new URL(request.url()).pathname.replace(/^\/api\/openscreengen/, ''),
      query: new URL(request.url()).search,
      body,
      auth: request.headers()['authorization'] ?? null,
    };
    this.calls.push(call);

    const key = `${call.method} ${call.path}`;
    const gate = this.held.get(key);
    if (gate) await gate;
    if (key === 'GET /auth/methods' && this.methodsOutOfReach) {
      await route.abort('connectionfailed');
      return;
    }
    let answer: Answer;
    if (key === 'GET /auth/methods') {
      answer = {
        status: 200,
        body: {
          enabled: true, writes: true, signin: true, google: true, github: true, githubPat: false,
          email: this.emailDoor, emailRetryAfter: this.emailRetryAfter, cloudProjectLimit: 5,
        },
      };
    } else {
      const queue = this.queued.get(key) ?? [];
      answer = (queue.length > 1 ? queue.shift() : queue[0]) ?? { status: 503, body: { error: 'not part of this test' } };
    }
    if (answer.drop) {
      await route.abort('connectionfailed');
      return;
    }
    await route.fulfill({
      status: answer.status,
      contentType: 'application/json',
      headers: CORS,
      body: JSON.stringify(answer.body),
    });
    if (key === 'GET /auth/methods') this.methodsAnswered = true;
  }
}

const test = base.extend<{ emailDoor: boolean; box: FakeBox }>({
  emailDoor: [true, { option: true }],
  box: async ({ page, emailDoor }, use) => {
    const box = new FakeBox(emailDoor);
    await page.route('**/api/openscreengen/**', (route) => box.handle(route));
    await use(box);
  },
  // The base fixture's editor, booted only after the box is routed in: the app
  // asks the box which doors are open once per page load and keeps the answer.
  app: async ({ page, box }, use) => {
    void box;
    const editor = new Editor(page);
    await editor.goto();
    await use(editor);
  },
});

const SESSION_KEY = 'open-screenshot-generator.discover.session';
const VIEWER = { id: 'u1234567890abcd', handle: 'maker1234', name: 'maker1234', followers: 0 };

function dialogTitled(page: Page, title: string): Locator {
  return page.getByRole('dialog').filter({ has: page.getByRole('heading', { name: title, exact: true }) });
}

/** Opens the sign-in screen, or skips the test in a build with no box. */
async function openSignIn(app: Editor, page: Page, box: FakeBox): Promise<Locator> {
  await app.dismissStartDialog();
  await app.sidebarButton('Account').click();
  const dialog = dialogTitled(page, 'Sign in');
  await expect(dialog).toBeVisible();
  const asked = await expect
    .poll(() => box.methodsAnswered, { timeout: 5_000 })
    .toBe(true)
    .then(() => true, () => false);
  test.skip(!asked, 'this build has no NEXT_PUBLIC_DISCOVER_URL, so it has no email sign-in');
  return dialog;
}

async function storedSession(page: Page): Promise<Record<string, unknown> | null> {
  return page.evaluate((key) => JSON.parse(localStorage.getItem(key) ?? 'null'), SESSION_KEY);
}

const LAPSED_KEY = 'open-screenshot-generator.discover.lapsed';
const ACCOUNT_KEY = 'open-screenshot-generator.account';
const DAY = 24 * 60 * 60 * 1000;
const SENT: Answer = { status: 200, body: { ok: true, resendAfter: 0, expiresIn: 600, digits: 6 } };
/** GitHub connected for storage: a different account on the box from the email one. */
const GITHUB_STORAGE = { provider: 'github', account: { id: 'octo-cat', name: 'Octo Cat' }, accessToken: 'gho_e2e_token' };

function emailSession(token: string, issuedAt: number) {
  return {
    token, viewer: { ...VIEWER, name: 'Sam Rivera' }, provider: 'email', accountId: VIEWER.id,
    email: 'sam@example.com', needsName: false, issuedAt,
  };
}

/** localStorage as a returning person left it, written before the app's first script, on the first load only. */
async function seedStorage(page: Page, values: Record<string, unknown>): Promise<void> {
  await page.addInitScript((entries) => {
    if (sessionStorage.getItem('e2e-seeded')) return;
    sessionStorage.setItem('e2e-seeded', '1');
    for (const [key, value] of Object.entries(entries)) localStorage.setItem(key, JSON.stringify(value));
  }, values);
}

/** A GitHub account with no projects in it, for the storage tab's list. */
async function emptyGithub(page: Page): Promise<void> {
  await page.route('https://api.github.com/**', (route) =>
    route.fulfill({
      status: route.request().method() === 'OPTIONS' ? 204 : 200,
      contentType: 'application/json',
      headers: { ...CORS, 'Access-Control-Allow-Headers': 'Authorization, Content-Type, Accept, X-GitHub-Api-Version' },
      body: '[]',
    }));
}

/** GitHub taking one token, `good-token`, for Octo Cat, and turning down every other. */
async function githubWithToken(page: Page): Promise<void> {
  await page.route('https://api.github.com/**', (route) => {
    const headers = { ...CORS, 'Access-Control-Allow-Headers': 'Authorization, Content-Type, Accept, X-GitHub-Api-Version' };
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
    if (new URL(route.request().url()).pathname !== '/user') {
      return route.fulfill({ status: 200, contentType: 'application/json', headers, body: '[]' });
    }
    const good = route.request().headers()['authorization'] === 'Bearer good-token';
    return route.fulfill({
      status: good ? 200 : 401,
      contentType: 'application/json',
      headers,
      body: JSON.stringify(good ? { id: 42, login: 'octo-cat', name: 'Octo Cat' } : { message: 'Bad credentials' }),
    });
  });
}

/** Boots the editor after seeding, or skips the test in a build with no box. */
async function boot(page: Page, box: FakeBox): Promise<Editor> {
  const app = new Editor(page);
  await app.goto();
  await app.dismissStartDialog();
  const asked = await expect
    .poll(() => box.methodsAnswered, { timeout: 5_000 })
    .toBe(true)
    .then(() => true, () => false);
  test.skip(!asked, 'this build has no NEXT_PUBLIC_DISCOVER_URL, so it has no email sign-in');
  return app;
}

async function stored(page: Page, key: string): Promise<string | null> {
  return page.evaluate((name) => localStorage.getItem(name), key);
}

test.describe('sign in with an emailed code', () => {
  test('a new account gets a code, gets past a wrong one, names itself and signs out', async ({ app, page, box }) => {
    box.answer('POST /auth/email/code',
      { status: 200, body: { ok: true, resendAfter: 30, expiresIn: 600, digits: 6 } },
      { status: 429, body: { reason: 'wait', retryAfter: 3 } });
    box.answer('POST /auth/email',
      { status: 400, body: { reason: 'wrong', attemptsLeft: 4 } },
      { status: 200, body: { token: 'tok-1', record: VIEWER, isNew: true, needsName: true } });
    box.answer('PATCH /me', { status: 200, body: { record: { ...VIEWER, name: 'Sam Rivera' } } });

    const start = await openSignIn(app, page, box);
    await start.getByRole('textbox', { name: 'Email address', exact: true }).fill('  Sam@Example.COM ');
    await start.getByRole('button', { name: 'Send code', exact: true }).click();

    const codeStep = dialogTitled(page, 'Enter code');
    await expect(codeStep).toContainText('Enter the 6-digit code sent to sam@example.com');
    expect(box.callsTo('POST /auth/email/code').map((call) => call.body)).toEqual([{ email: 'sam@example.com' }]);
    await expect(codeStep.getByRole('button', { name: /^Resend in \d+ seconds?$/ })).toBeDisabled();
    await expect(codeStep.getByRole('textbox', { name: 'Sign-in code', exact: true })).toBeFocused();

    // Closing the dialog to go and read the mail keeps the code step.
    await page.keyboard.press('Escape');
    await expect(codeStep).toBeHidden();
    await app.sidebarButton('Account').click();
    await expect(codeStep).toContainText('Enter the 6-digit code sent to sam@example.com');

    // Asking again too soon still lands on the code step, counting down.
    await codeStep.getByRole('button', { name: 'Back to sign-in options', exact: true }).click();
    await dialogTitled(page, 'Sign in').getByRole('textbox', { name: 'Email address', exact: true }).fill('sam@example.com');
    await dialogTitled(page, 'Sign in').getByRole('button', { name: 'Send code', exact: true }).click();
    await expect(codeStep.getByRole('button', { name: /^Resend in [1-3] seconds?$/ })).toBeDisabled();
    expect(box.callsTo('POST /auth/email/code')).toHaveLength(2);

    // Opened only to connect storage, the dialog offers storage. The code step
    // is back at the next ordinary opening, with the wait that ran out while it
    // was hidden over.
    await page.keyboard.press('Escape');
    await expect(codeStep).toBeHidden();
    await page.getByTitle('Save this project, or upload it to a store').click();
    await page.getByRole('menuitem', { name: /^To your own storage/ }).click();
    const storageOnly = dialogTitled(page, 'Sign in');
    await expect(storageOnly).toContainText('Connect Google Drive or GitHub to save this project');
    await expect(storageOnly.getByRole('button', { name: 'Continue with Google', exact: true })).toBeVisible();
    await expect(storageOnly.getByRole('textbox', { name: 'Email address', exact: true })).toHaveCount(0);
    await expect(storageOnly.getByRole('textbox', { name: 'Sign-in code', exact: true })).toHaveCount(0);
    await page.waitForTimeout(3_500);
    await page.keyboard.press('Escape');
    await expect(storageOnly).toBeHidden();
    await app.sidebarButton('Account').click();
    await expect(codeStep).toContainText('Enter the 6-digit code sent to sam@example.com');
    await expect(codeStep.getByRole('button', { name: 'Resend code', exact: true })).toBeEnabled();

    // Six digits send themselves.
    const code = codeStep.getByRole('textbox', { name: 'Sign-in code', exact: true });
    await code.fill('000000');
    await expect(codeStep.getByRole('alert')).toHaveText('Wrong code, 4 tries left');
    expect(await storedSession(page)).toBeNull();
    await code.fill('123456');

    const nameStep = dialogTitled(page, 'Your name');
    await expect(nameStep.getByRole('textbox', { name: 'Your name', exact: true })).toBeFocused();
    expect(box.callsTo('POST /auth/email').map((call) => call.body)).toEqual([
      { email: 'sam@example.com', code: '000000' },
      { email: 'sam@example.com', code: '123456' },
    ]);
    await nameStep.getByRole('textbox', { name: 'Your name', exact: true }).fill('Sam Rivera');
    await nameStep.getByRole('button', { name: 'Save name', exact: true }).click();

    const account = dialogTitled(page, 'Your account');
    await expect(account).toContainText('Sam Rivera');
    await expect(account).toContainText('sam@example.com');
    expect(box.callsTo('PATCH /me').map((call) => [call.auth, call.body])).toEqual([['Bearer tok-1', { name: 'Sam Rivera' }]]);
    expect(await storedSession(page)).toMatchObject({ provider: 'email', token: 'tok-1', email: 'sam@example.com', needsName: false });

    // The rail names the account, and Sign out from there ends the session.
    await page.keyboard.press('Escape');
    await expect(account).toBeHidden();
    await page.getByRole('button', { name: 'Account, Sam Rivera', exact: true }).first().click();
    await account.getByRole('button', { name: 'Sign out', exact: true }).click();
    await expect(dialogTitled(page, 'Sign in')).toBeVisible();
    expect(await storedSession(page)).toBeNull();
    await page.keyboard.press('Escape');
    await expect(app.sidebarButton('Account')).toBeVisible();
  });

  test('a resend that fails says the last code still works', async ({ app, page, box }) => {
    box.answer('POST /auth/email/code',
      SENT,
      { status: 502, body: { error: 'Could not send your code', reason: 'send' } },
      { status: 503, body: { error: 'Email sign-in is unavailable right now', reason: 'off', retryAfter: 300 } });
    box.answer('POST /auth/email', { status: 200, body: { token: 'tok-1', record: { ...VIEWER, name: 'Sam Rivera' }, needsName: false } });

    const start = await openSignIn(app, page, box);
    await start.getByRole('textbox', { name: 'Email address', exact: true }).fill('sam@example.com');
    await start.getByRole('button', { name: 'Send code', exact: true }).click();
    const codeStep = dialogTitled(page, 'Enter code');
    const resend = codeStep.getByRole('button', { name: 'Resend code', exact: true });

    // The mail for one address bounced.
    await resend.click();
    await expect.poll(() => box.callsTo('POST /auth/email/code').length).toBe(2);
    await expect(resend).toBeEnabled();
    await expect(codeStep.getByRole('status')).toHaveText("Couldn't send a new code. Your last code still works");
    await expect(codeStep.getByRole('alert')).toHaveCount(0);

    // The mail server is down altogether, so the box pauses sending: Resend
    // waits for the pause, and the last code still works meanwhile.
    await resend.click();
    await expect.poll(() => box.callsTo('POST /auth/email/code').length).toBe(3);
    // The note comes back only once the answer is in. Resend is off while a
    // send is in flight too, so it is checked after.
    await expect(codeStep.getByRole('status')).toHaveText("Couldn't send a new code. Your last code still works");
    await expect(resend).toBeDisabled();
    await expect(codeStep.getByRole('alert')).toHaveCount(0);

    await codeStep.getByRole('textbox', { name: 'Sign-in code', exact: true }).fill('123456');
    await expect(dialogTitled(page, 'Your account')).toContainText('Sam Rivera');
    expect(box.callsTo('POST /auth/email').map((call) => call.body)).toEqual([{ email: 'sam@example.com', code: '123456' }]);
  });

  test('a mail server that is down hides the form and points to Google and GitHub', async ({ app, page, box }) => {
    box.answer('POST /auth/email/code',
      { status: 503, body: { error: 'Email sign-in is unavailable right now', reason: 'off', retryAfter: 4 } },
      SENT);

    const start = await openSignIn(app, page, box);
    await start.getByRole('textbox', { name: 'Email address', exact: true }).fill('sam@example.com');
    await start.getByRole('button', { name: 'Send code', exact: true }).click();
    await expect(start.getByRole('status')).toHaveText("Email sign-in isn't working right now. Use Google or GitHub, or try again later");
    await expect(start.getByRole('textbox', { name: 'Email address', exact: true })).toHaveCount(0);
    await expect(start.getByRole('button', { name: 'Continue with Google', exact: true })).toBeVisible();
    await expect(start.getByRole('button', { name: /^Continue with GitHub/ })).toBeVisible();
    expect(box.callsTo('POST /auth/email/code')).toHaveLength(1);

    // The form is back once the box's pause is over, with the dialog still open.
    const address = start.getByRole('textbox', { name: 'Email address', exact: true });
    await expect(address).toBeVisible({ timeout: 8_000 });
    await expect(start.getByRole('status')).toHaveCount(0);
    await address.fill('sam@example.com');
    await start.getByRole('button', { name: 'Send code', exact: true }).click();
    await expect(dialogTitled(page, 'Enter code')).toContainText('Enter the 6-digit code sent to sam@example.com');
    expect(box.callsTo('POST /auth/email/code')).toHaveLength(2);
  });

  test('an email sign-in that runs out asks for a new code, never for the GitHub account beside it', async ({ page, box }) => {
    await emptyGithub(page);
    await seedStorage(page, {
      [SESSION_KEY]: emailSession('tok-old', Date.now() - 2 * DAY),
      [ACCOUNT_KEY]: GITHUB_STORAGE,
    });
    box.answer('POST /auth/refresh', { status: 401, body: { error: 'bad token' } });
    // Would be a different account on the box. Never asked for.
    box.answer('POST /auth/github', { status: 200, body: { token: 'tok-gh', record: { ...VIEWER, id: 'ugithub00000000', name: 'Octo Cat' } } });
    box.answer('POST /auth/email/code', SENT,
      { status: 429, body: { reason: 'wait', retryAfter: 1 } },
      { status: 502, body: { error: 'Could not send your code', reason: 'send' } });
    box.answer('POST /auth/email', { status: 200, body: { token: 'tok-new', record: { ...VIEWER, name: 'Sam Rivera' }, needsName: false } });

    const app = await boot(page, box);
    // The day-old token is traded in, and the box no longer takes it.
    await expect.poll(() => box.callsTo('POST /auth/refresh').length).toBe(1);
    await expect.poll(() => stored(page, LAPSED_KEY)).not.toBeNull();
    expect(await storedSession(page)).toBeNull();

    const account = dialogTitled(page, 'Your account');
    await page.getByRole('button', { name: 'Account, Octo Cat', exact: true }).first().click();
    await expect(account).toContainText('Your email sign-in ended');
    await expect(account).toContainText('Send a new code to sam@example.com to get back to your cloud projects');
    await expect(account.getByRole('button', { name: 'Delete account', exact: true })).toHaveCount(0);

    // Reloading does not switch to the GitHub account either.
    await page.keyboard.press('Escape');
    await app.goto();
    await app.dismissStartDialog();
    await page.getByRole('button', { name: 'Account, Octo Cat', exact: true }).first().click();
    await expect(account).toContainText('Your email sign-in ended');
    await page.waitForTimeout(1_000);
    expect(box.callsTo('POST /auth/github')).toHaveLength(0);
    expect(await storedSession(page)).toBeNull();

    // A new code, and leaving the code step goes back to the account.
    await account.getByRole('button', { name: 'Send code', exact: true }).click();
    const codeStep = dialogTitled(page, 'Enter code');
    await expect(codeStep).toContainText('Enter the 6-digit code sent to sam@example.com');
    await codeStep.getByRole('button', { name: 'Back to your account', exact: true }).click();
    await expect(account).toContainText('Your email sign-in ended');

    // Asking again too soon lands on the code step too. This view never learned
    // how long that code lasts, so a resend that bounces does not say it works.
    await account.getByRole('button', { name: 'Send code', exact: true }).click();
    const resend = codeStep.getByRole('button', { name: 'Resend code', exact: true });
    await resend.click();
    await expect(codeStep.getByRole('alert')).toHaveText("Couldn't send a code. Try again or use Google or GitHub");
    await expect(codeStep.getByRole('status')).toHaveCount(0);

    await codeStep.getByRole('textbox', { name: 'Sign-in code', exact: true }).fill('123456');
    await expect(account).toContainText('sam@example.com');
    await expect(account).not.toContainText('Your email sign-in ended');
    expect(box.callsTo('POST /auth/email/code').map((call) => call.body)).toEqual([
      { email: 'sam@example.com' },
      { email: 'sam@example.com' },
      { email: 'sam@example.com' },
    ]);
    expect(box.callsTo('POST /auth/email').map((call) => call.body)).toEqual([{ email: 'sam@example.com', code: '123456' }]);
    expect(await storedSession(page)).toMatchObject({ provider: 'email', token: 'tok-new', email: 'sam@example.com' });
    expect(await stored(page, LAPSED_KEY)).toBeNull();
    expect(box.callsTo('POST /auth/github')).toHaveLength(0);
    await page.keyboard.press('Escape');
    await expect(page.getByRole('button', { name: 'Account, Sam Rivera', exact: true }).first()).toBeVisible();
  });

  test('Delete account deletes it on the server and signs this device out', async ({ page, box }) => {
    await emptyGithub(page);
    await seedStorage(page, {
      [SESSION_KEY]: emailSession('tok-1', Date.now()),
      [ACCOUNT_KEY]: GITHUB_STORAGE,
    });
    box.answer('DELETE /account',
      { status: 503, body: { error: 'writes are paused' } },
      { status: 200, body: { ok: true } });

    const app = await boot(page, box);
    await page.getByRole('button', { name: 'Account, Sam Rivera', exact: true }).first().click();
    const account = dialogTitled(page, 'Your account');
    await account.getByRole('button', { name: 'Delete account', exact: true }).click();
    const confirm = page.getByRole('alertdialog').filter({ has: page.getByRole('heading', { name: 'Delete your account?', exact: true }) });
    await expect(confirm).toContainText('Sam Rivera');
    await expect(confirm).toContainText('sam@example.com');
    await expect(confirm).toContainText('Projects on this device and in your Google Drive or GitHub stay');

    // A server that says no leaves everything as it was.
    await confirm.getByRole('button', { name: 'Delete account', exact: true }).click();
    await expect(page.getByText("Couldn't delete your account", { exact: true })).toBeVisible();
    await expect(page.getByText('Account changes are paused on our server. Try again later', { exact: true })).toBeVisible();
    await expect(confirm).toBeVisible();
    expect(await storedSession(page)).toMatchObject({ token: 'tok-1' });

    await confirm.getByRole('button', { name: 'Delete account', exact: true }).click();
    await expect(page.getByText('Account deleted', { exact: true })).toBeVisible();
    await expect(confirm).toBeHidden();
    await expect(account).toBeHidden();
    expect(box.callsTo('DELETE /account').map((call) => [call.auth, call.query])).toEqual([
      ['Bearer tok-1', `?account=${VIEWER.id}`],
      ['Bearer tok-1', `?account=${VIEWER.id}`],
    ]);
    expect(await storedSession(page)).toBeNull();
    expect(await stored(page, LAPSED_KEY)).toBeNull();
    expect(await stored(page, ACCOUNT_KEY)).toBeNull();
    await expect(app.sidebarButton('Account')).toBeVisible();
    expect(box.callsTo('POST /auth/github')).toHaveLength(0);
  });

  test('Delete account during a switch of GitHub accounts waits for the account on screen, never deleting the one before', async ({ page, box }) => {
    await emptyGithub(page);
    await seedStorage(page, {
      // Still the session of the GitHub account connected before Octo Cat.
      [SESSION_KEY]: {
        token: 'tok-previous', viewer: { ...VIEWER, id: 'uprevious000000', name: 'Previous Account' },
        provider: 'github', accountId: 'previous-account',
      },
      [ACCOUNT_KEY]: GITHUB_STORAGE,
    });
    const finishSwitch = box.hold('POST /auth/github');
    box.answer('POST /auth/github', { status: 200, body: { token: 'tok-octo', record: { ...VIEWER, id: 'uoctocat0000000', name: 'Octo Cat' } } });
    box.answer('DELETE /account', { status: 200, body: { ok: true } });

    await boot(page, box);
    // The switch is under way: the box has been asked for Octo Cat's session.
    await expect.poll(() => box.callsTo('POST /auth/github').length).toBe(1);
    expect(await storedSession(page)).toMatchObject({ token: 'tok-previous' });

    await page.getByRole('button', { name: 'Account, Octo Cat', exact: true }).first().click();
    const account = dialogTitled(page, 'Your account');
    // The previous account's session is no way to reach Octo Cat's account on
    // the box, so there is nothing to delete until Octo Cat's own arrives.
    await expect(account.getByRole('button', { name: 'Sign out', exact: true })).toBeVisible();
    await page.waitForTimeout(1_000);
    await expect(account.getByRole('button', { name: 'Delete account', exact: true })).toHaveCount(0);

    finishSwitch();
    await account.getByRole('button', { name: 'Delete account', exact: true }).click();
    const confirm = page.getByRole('alertdialog').filter({ has: page.getByRole('heading', { name: 'Delete your account?', exact: true }) });
    await expect(confirm).toContainText('Octo Cat');
    await confirm.getByRole('button', { name: 'Delete account', exact: true }).click();
    await expect(page.getByText('Account deleted', { exact: true })).toBeVisible();
    expect(box.callsTo('DELETE /account').map((call) => [call.auth, call.query])).toEqual([
      ['Bearer tok-octo', '?account=uoctocat0000000'],
    ]);
    expect(box.callsTo('POST /auth/github')).toHaveLength(1);
    expect(await storedSession(page)).toBeNull();
    expect(await stored(page, ACCOUNT_KEY)).toBeNull();
  });

  test('a refused delete is never retried on a new account the same GitHub login stands for', async ({ page, box }) => {
    await emptyGithub(page);
    const confirmed = { ...VIEWER, id: 'uoctocat0000001', name: 'Octo Cat' };
    await seedStorage(page, {
      [SESSION_KEY]: { token: 'tok-octo-1', viewer: confirmed, provider: 'github', accountId: 'octo-cat' },
      [ACCOUNT_KEY]: GITHUB_STORAGE,
    });
    // The account went meanwhile, deleted from another device: its token is
    // refused, and signing in with the same login makes a new, empty account.
    box.answer('DELETE /account', { status: 401, body: { error: 'bad token' } }, { status: 200, body: { ok: true } });
    box.answer('POST /auth/github', {
      status: 200,
      body: { token: 'tok-octo-2', record: { ...VIEWER, id: 'uoctocat0000002', name: 'Octo Cat' } },
    });

    await boot(page, box);
    await page.getByRole('button', { name: 'Account, Octo Cat', exact: true }).first().click();
    const account = dialogTitled(page, 'Your account');
    await account.getByRole('button', { name: 'Delete account', exact: true }).click();
    const confirm = page.getByRole('alertdialog').filter({ has: page.getByRole('heading', { name: 'Delete your account?', exact: true }) });
    await confirm.getByRole('button', { name: 'Delete account', exact: true }).click();

    await expect(page.getByText("Couldn't delete your account", { exact: true })).toBeVisible();
    await expect(page.getByText('The signed-in account changed. Check it and try again', { exact: true })).toBeVisible();
    await page.waitForTimeout(1_000);
    expect(box.callsTo('DELETE /account').map((call) => [call.auth, call.query])).toEqual([
      ['Bearer tok-octo-1', '?account=uoctocat0000001'],
    ]);
    // Nothing was signed out: GitHub stays connected, now with the new account's session.
    expect(await stored(page, ACCOUNT_KEY)).not.toBeNull();
    expect(await storedSession(page)).toMatchObject({ token: 'tok-octo-2' });
    await expect(page.getByText('Account deleted', { exact: true })).toHaveCount(0);
  });

  test('a code already sent still goes in when Account opens during a mail pause, with Resend off', async ({ app, page, box }) => {
    box.answer('POST /auth/email/code', SENT,
      { status: 502, body: { error: 'Could not send your code', reason: 'send' } });
    box.answer('POST /auth/email', { status: 200, body: { token: 'tok-1', record: { ...VIEWER, name: 'Sam Rivera' }, needsName: false } });

    const start = await openSignIn(app, page, box);
    await start.getByRole('textbox', { name: 'Email address', exact: true }).fill('sam@example.com');
    await start.getByRole('button', { name: 'Send code', exact: true }).click();
    const codeStep = dialogTitled(page, 'Enter code');
    await expect(codeStep).toContainText('Enter the 6-digit code sent to sam@example.com');
    await codeStep.getByRole('button', { name: 'Resend code', exact: true }).click();
    await expect(codeStep.getByRole('status')).toHaveText("Couldn't send a new code. Your last code still works");

    // Meanwhile the box's mail server fails, and it pauses sending for five minutes.
    box.emailDoor = false;
    box.emailRetryAfter = 300;
    await page.keyboard.press('Escape');
    await expect(codeStep).toBeHidden();
    // An answer a few seconds old is reused; an older one is asked for again.
    await page.waitForTimeout(5_500);
    const asked = box.callsTo('GET /auth/methods').length;
    await app.sidebarButton('Account').click();
    await expect.poll(() => box.callsTo('GET /auth/methods').length).toBe(asked + 1);

    // Sending waits for the pause; the code in the inbox does not.
    await expect(codeStep.getByRole('button', { name: 'Resend code', exact: true })).toBeDisabled();
    await expect(codeStep.getByRole('textbox', { name: 'Sign-in code', exact: true })).toBeVisible();
    await codeStep.getByRole('textbox', { name: 'Sign-in code', exact: true }).fill('123456');
    await expect(page.getByText('Signed in', { exact: true })).toBeVisible();
    expect(box.callsTo('POST /auth/email').map((call) => call.body)).toEqual([{ email: 'sam@example.com', code: '123456' }]);
    expect(box.callsTo('POST /auth/email/code')).toHaveLength(2);
  });

  test('a tab opened while mail was down offers the form once the box says it is back', async ({ page, box }) => {
    box.emailDoor = false;
    box.emailRetryAfter = 2;
    const app = await boot(page, box);
    await app.sidebarButton('Account').click();
    const start = dialogTitled(page, 'Sign in');
    await expect(start.getByRole('button', { name: 'Continue with Google', exact: true })).toBeVisible();
    await expect(start.getByRole('textbox', { name: 'Email address', exact: true })).toHaveCount(0);
    await expect(start.getByRole('status')).toHaveText("Email sign-in isn't working right now. Use Google or GitHub, or try again later");

    // Mail goes out again. The box is asked again when it said, with the dialog still open.
    box.emailDoor = true;
    box.emailRetryAfter = null;
    await expect(start.getByRole('textbox', { name: 'Email address', exact: true })).toBeVisible({ timeout: 8_000 });
    await expect(start.getByRole('status')).toHaveCount(0);
  });

  test('a check that fails as a mail pause ends keeps the note, and the box is asked again within seconds', async ({ page, box }) => {
    // A fake clock from the first script on, so five minutes can pass at once.
    await page.clock.install();
    box.emailDoor = false;
    box.emailRetryAfter = 300;
    const app = await boot(page, box);
    await app.sidebarButton('Account').click();
    const start = dialogTitled(page, 'Sign in');
    const note = start.getByRole('status');
    const emailField = start.getByRole('textbox', { name: 'Email address', exact: true });
    await expect(note).toHaveText("Email sign-in isn't working right now. Use Google or GitHub, or try again later");

    // When the pause ends the box is out of reach. The note stays, since the
    // form is still away.
    box.methodsOutOfReach = true;
    const asked = box.callsTo('GET /auth/methods').length;
    await page.clock.fastForward('05:02');
    await expect.poll(() => box.callsTo('GET /auth/methods').length).toBeGreaterThan(asked);
    await page.clock.fastForward(1_000);
    await expect(note).toHaveText("Email sign-in isn't working right now. Use Google or GitHub, or try again later");
    await expect(emailField).toHaveCount(0);

    // Mail goes out again, and the next check is seconds away, not five minutes.
    box.methodsOutOfReach = false;
    box.emailDoor = true;
    box.emailRetryAfter = null;
    await page.clock.fastForward(6_000);
    await expect(emailField).toBeVisible();
    await expect(note).toHaveCount(0);
  });

  test('a clock set back an hour during a mail pause does not hold the next check for an hour', async ({ page, box }) => {
    await page.clock.install();
    box.emailDoor = false;
    box.emailRetryAfter = 300;
    const app = await boot(page, box);
    await app.sidebarButton('Account').click();
    const start = dialogTitled(page, 'Sign in');
    const note = start.getByRole('status');
    const emailField = start.getByRole('textbox', { name: 'Email address', exact: true });
    await expect(note).toHaveText("Email sign-in isn't working right now. Use Google or GitHub, or try again later");

    // Two minutes in, the computer's clock is set back an hour. When the pause
    // ends, the box is out of reach.
    await page.clock.fastForward('02:00');
    await page.clock.setSystemTime(await page.evaluate(() => Date.now() - 3_600_000));
    box.methodsOutOfReach = true;
    const asked = box.callsTo('GET /auth/methods').length;
    await page.clock.fastForward('03:02');
    await expect.poll(() => box.callsTo('GET /auth/methods').length).toBeGreaterThan(asked);
    await page.clock.fastForward(1_000);
    await expect(note).toHaveText("Email sign-in isn't working right now. Use Google or GitHub, or try again later");
    await expect(emailField).toHaveCount(0);

    // Mail goes out again, and the next check is seconds away, not an hour.
    box.methodsOutOfReach = false;
    box.emailDoor = true;
    box.emailRetryAfter = null;
    await page.clock.fastForward(6_000);
    await expect(emailField).toBeVisible();
    await expect(note).toHaveCount(0);
  });

  test('a clock set back an hour stretches none of the waits on the code step', async ({ page, box }) => {
    await page.clock.install();
    box.answer('POST /auth/email/code',
      { status: 200, body: { ok: true, resendAfter: 30, expiresIn: 60, digits: 6 } },
      { status: 503, body: { error: 'Email sign-in is unavailable right now', reason: 'off', retryAfter: 60 } });
    const setClockBack = async () =>
      page.clock.setSystemTime(await page.evaluate(() => Date.now() - 3_600_000));
    const app = await boot(page, box);
    await app.sidebarButton('Account').click();
    const start = dialogTitled(page, 'Sign in');
    await start.getByRole('textbox', { name: 'Email address', exact: true }).fill('sam@example.com');
    await start.getByRole('button', { name: 'Send code', exact: true }).click();
    const codeStep = dialogTitled(page, 'Enter code');
    await expect(codeStep).toContainText('Enter the 6-digit code sent to sam@example.com');

    // The computer's clock is set back an hour. Resend still counts down from
    // half a minute, not from an hour and a half.
    await setClockBack();
    await page.clock.fastForward(1_000);
    await expect(codeStep.getByRole('button', { name: /^Resend in (2\d|30) seconds$/ })).toBeDisabled();
    await page.clock.fastForward(30_000);
    const resend = codeStep.getByRole('button', { name: 'Resend code', exact: true });
    await expect(resend).toBeEnabled();

    // The code's minute is over, and the box pauses sending for five minutes.
    // Account opened again says to try later, not that the last code works.
    await page.clock.fastForward(30_000);
    box.emailDoor = false;
    box.emailRetryAfter = 300;
    await page.keyboard.press('Escape');
    await expect(codeStep).toBeHidden();
    await app.sidebarButton('Account').click();
    await expect(codeStep.getByRole('status')).toHaveText('Sending new codes is paused. Try again later');
    await expect(resend).toBeDisabled();

    // Mail is back when the pause ends. A resend then finds it down again,
    // and the box pauses sending for a minute.
    box.emailDoor = true;
    box.emailRetryAfter = null;
    await page.clock.fastForward('05:02');
    await expect(resend).toBeEnabled();
    await resend.click();
    await expect(codeStep.getByRole('alert')).toHaveText('Email sign-in is unavailable. Use Google or GitHub');
    await expect(codeStep.getByRole('status')).toHaveCount(0);
    await expect(resend).toBeDisabled();

    // The clock is set back another hour during that minute. Resend is back
    // after the minute all the same.
    await setClockBack();
    await page.clock.fastForward(61_000);
    await expect(resend).toBeEnabled();
    expect(box.callsTo('POST /auth/email/code')).toHaveLength(2);
  });

  test('a resend that fails says the last code works only as long as the box said it would', async ({ page, box }) => {
    await page.clock.install();
    box.answer('POST /auth/email/code',
      { status: 200, body: { ok: true, resendAfter: 0, expiresIn: 90, digits: 6 } },
      { status: 502, body: { error: 'Could not send your code', reason: 'send' } });
    const app = await boot(page, box);
    await app.sidebarButton('Account').click();
    const start = dialogTitled(page, 'Sign in');
    await start.getByRole('textbox', { name: 'Email address', exact: true }).fill('sam@example.com');
    // The box takes 15 seconds to answer. Its 90 seconds can start any time
    // before it answers, so the screen counts them from the moment it asked.
    const answer = box.hold('POST /auth/email/code');
    const askedAt = await page.evaluate(() => Date.now());
    await start.getByRole('button', { name: 'Send code', exact: true }).click();
    await expect.poll(() => box.callsTo('POST /auth/email/code').length).toBe(1);
    await page.clock.fastForward(15_000);
    answer();
    const codeStep = dialogTitled(page, 'Enter code');
    await expect(codeStep).toContainText('Enter the 6-digit code sent to sam@example.com');
    await codeStep.getByRole('button', { name: 'Help with email codes', exact: true }).click();
    await expect(page.getByRole('tooltip')).toContainText('Only the latest code works. It expires after 90 seconds');

    // The mail bounces. The code already sent works for its 90 seconds, and the
    // note says so until then, not until the next whole minute.
    const resend = codeStep.getByRole('button', { name: 'Resend code', exact: true });
    await resend.click();
    const note = codeStep.getByRole('status');
    await expect(note).toHaveText("Couldn't send a new code. Your last code still works");
    // From here the page's clock moves only when the test moves it, so a check
    // that waits cannot carry it on to a later end.
    await page.clock.pauseAt(askedAt + 80_000);
    await expect(note).toHaveText("Couldn't send a new code. Your last code still works");
    await page.clock.runFor(12_000);
    await expect(codeStep.getByRole('alert')).toHaveText("Couldn't send a code. Try again or use Google or GitHub");
    await expect(note).toHaveCount(0);
    await expect(resend).toBeEnabled();
  });

  test('the last code is not taken as working past its life after a second send or a sleep', async ({ page, box }) => {
    await page.clock.install();
    box.answer('POST /auth/email/code',
      { status: 200, body: { ok: true, resendAfter: 60, expiresIn: 600, digits: 6 } },
      { status: 429, body: { reason: 'wait', retryAfter: 40 } },
      { status: 502, body: { error: 'Could not send your code', reason: 'send' } });
    const app = await boot(page, box);
    await app.sidebarButton('Account').click();
    const start = dialogTitled(page, 'Sign in');
    await start.getByRole('textbox', { name: 'Email address', exact: true }).fill('sam@example.com');
    await start.getByRole('button', { name: 'Send code', exact: true }).click();
    const codeStep = dialogTitled(page, 'Enter code');
    await expect(codeStep).toContainText('Enter the 6-digit code sent to sam@example.com');

    // Twenty seconds on, the same address is sent again. The box says to wait,
    // and the code step is back for the first code, which keeps its own ten minutes.
    await page.clock.fastForward(20_000);
    await codeStep.getByRole('button', { name: 'Back to sign-in options', exact: true }).click();
    await start.getByRole('button', { name: 'Send code', exact: true }).click();
    await expect(codeStep.getByRole('button', { name: /^Resend in (39|40) seconds$/ })).toBeDisabled();

    // A resend after the wait bounces, so the first code is still the one to type.
    await page.clock.fastForward(41_000);
    const resend = codeStep.getByRole('button', { name: 'Resend code', exact: true });
    await resend.click();
    await expect(codeStep.getByRole('status')).toHaveText("Couldn't send a new code. Your last code still works");

    // The dialog is closed and the computer sleeps past that code's ten minutes:
    // its clock moves on, the page's own clock and timers do not. Account opened
    // again no longer says the code works.
    await page.keyboard.press('Escape');
    await expect(codeStep).toBeHidden();
    await page.clock.setSystemTime(await page.evaluate(() => Date.now() + 540_000));
    await app.sidebarButton('Account').click();
    await expect(codeStep.getByRole('alert')).toHaveText("Couldn't send a code. Try again or use Google or GitHub");
    await expect(codeStep.getByRole('status')).toHaveCount(0);
    expect(box.callsTo('POST /auth/email/code')).toHaveLength(3);
  });

  test('a code step left open while the computer sleeps catches up within a minute of waking', async ({ page, box }) => {
    await page.clock.install();
    box.answer('POST /auth/email/code',
      { status: 200, body: { ok: true, resendAfter: 0, expiresIn: 600, digits: 6 } },
      { status: 502, body: { error: 'Could not send your code', reason: 'send' } });
    const app = await boot(page, box);
    await app.sidebarButton('Account').click();
    const start = dialogTitled(page, 'Sign in');
    await start.getByRole('textbox', { name: 'Email address', exact: true }).fill('sam@example.com');
    await start.getByRole('button', { name: 'Send code', exact: true }).click();
    const codeStep = dialogTitled(page, 'Enter code');
    await codeStep.getByRole('button', { name: 'Resend code', exact: true }).click();
    await expect(codeStep.getByRole('status')).toHaveText("Couldn't send a new code. Your last code still works");

    // An hour asleep with the dialog open: the computer's clock moves on, the
    // page's own clock and timers do not. A minute after waking, the note no
    // longer says the code works.
    await page.clock.setSystemTime(await page.evaluate(() => Date.now() + 3_600_000));
    await page.clock.fastForward(61_000);
    await expect(codeStep.getByRole('alert')).toHaveText("Couldn't send a code. Try again or use Google or GitHub");
    await expect(codeStep.getByRole('status')).toHaveCount(0);
  });

  test('a resend turned down for a mail pause stops saying so when the pause ends', async ({ page, box }) => {
    await page.clock.install();
    box.answer('POST /auth/email/code',
      { status: 200, body: { ok: true, resendAfter: 0, expiresIn: 120, digits: 6 } },
      { status: 503, body: { error: 'Email sign-in is unavailable right now', reason: 'off', retryAfter: 30 } });
    const app = await boot(page, box);
    await app.sidebarButton('Account').click();
    const start = dialogTitled(page, 'Sign in');
    await start.getByRole('textbox', { name: 'Email address', exact: true }).fill('sam@example.com');
    await start.getByRole('button', { name: 'Send code', exact: true }).click();
    const codeStep = dialogTitled(page, 'Enter code');
    const resend = codeStep.getByRole('button', { name: 'Resend code', exact: true });
    await resend.click();
    await expect(codeStep.getByRole('status')).toHaveText("Couldn't send a new code. Your last code still works");
    await expect(resend).toBeDisabled();

    // The pause ends before the code's two minutes do: Resend is back, and the
    // note about the pause goes with it.
    await page.clock.fastForward(31_000);
    await expect(resend).toBeEnabled();
    await expect(codeStep.getByRole('status')).toHaveCount(0);
    await expect(codeStep.getByRole('alert')).toHaveCount(0);
  });

  test('a code the box may have ended is not said to work when a resend fails', async ({ page, box }) => {
    // Each round: a code is typed, the box answers, and a resend bounces. Only a
    // wrong code with tries left shows the code in the inbox still works. Any
    // other answer may mean the box locked that code, spent it or let it run
    // out (045_email_auth.pb.js spends a code before it looks at the account).
    const rounds: { label: string; answer: Answer; works: boolean }[] = [
      { label: 'a wrong code with tries left', works: true,
        answer: { status: 400, body: { error: 'This code is incorrect', reason: 'wrong', attemptsLeft: 3 } } },
      { label: 'a locked code', works: false,
        answer: { status: 400, body: { error: 'Too many tries for this code', reason: 'locked', attemptsLeft: 0 } } },
      { label: 'a wrong code with no tries left', works: false,
        answer: { status: 400, body: { error: 'Too many tries for this code', reason: 'wrong', attemptsLeft: 0 } } },
      { label: 'a used code', works: false,
        answer: { status: 400, body: { error: 'This code has already been used', reason: 'used' } } },
      { label: 'an expired code', works: false,
        answer: { status: 400, body: { error: 'This code has expired', reason: 'expired' } } },
      { label: 'a code spent on an account that opens with Google', works: false,
        answer: { status: 409, body: { error: 'Continue with Google to open this account', reason: 'google_account' } } },
      { label: 'a code spent on a banned account', works: false,
        answer: { status: 403, body: { error: 'banned' } } },
      { label: 'a server error', works: false,
        answer: { status: 500, body: { error: 'Could not check your code' } } },
      { label: 'a dropped connection', works: false,
        answer: { status: 0, body: null, drop: true } },
    ];
    const fresh: Answer = { status: 200, body: { ok: true, resendAfter: 0, expiresIn: 600, digits: 6 } };
    const bounce: Answer = { status: 502, body: { error: 'Could not send your code', reason: 'send' } };
    box.answer('POST /auth/email/code', fresh, ...rounds.flatMap(() => [bounce, fresh]));
    box.answer('POST /auth/email',
      ...rounds.map((round) => round.answer),
      { status: 400, body: { error: 'Too many tries for this code', reason: 'locked', attemptsLeft: 0 } });

    const app = await boot(page, box);
    await app.sidebarButton('Account').click();
    const start = dialogTitled(page, 'Sign in');
    await start.getByRole('textbox', { name: 'Email address', exact: true }).fill('sam@example.com');
    await start.getByRole('button', { name: 'Send code', exact: true }).click();
    const codeStep = dialogTitled(page, 'Enter code');
    const codeBox = codeStep.getByRole('textbox', { name: 'Sign-in code', exact: true });
    const resend = codeStep.getByRole('button', { name: 'Resend code', exact: true });
    const alert = codeStep.getByRole('alert');
    const note = codeStep.getByRole('status');

    for (const [index, round] of rounds.entries()) {
      await codeBox.fill(String(index + 1).repeat(6));
      await expect.poll(() => box.callsTo('POST /auth/email').length, round.label).toBe(index + 1);
      await expect(alert, round.label).toBeVisible();
      await resend.click();
      if (round.works) {
        await expect(note, `after ${round.label}`).toHaveText("Couldn't send a new code. Your last code still works");
        await expect(alert, `after ${round.label}`).toHaveCount(0);
      } else {
        await expect(alert, `after ${round.label}`).toHaveText("Couldn't send a code. Try again or use Google or GitHub");
        await expect(note, `after ${round.label}`).toHaveCount(0);
      }
      // A new code that arrives starts the next round.
      await resend.click();
      await expect(note, `the new code after ${round.label}`).toHaveText('Check your inbox for the new code');
    }

    // The help tip gives the code its life only while nothing has ended it.
    const tip = codeStep.getByRole('button', { name: 'Help with email codes', exact: true });
    await tip.click();
    await expect(page.getByRole('tooltip')).toContainText('Only the latest code works. It expires after 10 minutes');
    await codeBox.fill('000000');
    await expect(alert).toHaveText('Too many tries. Choose Resend code');
    await tip.click();
    await expect(page.getByRole('tooltip')).toContainText('Only the latest code works');
    await expect(page.getByRole('tooltip')).not.toContainText('expires');
  });

  test('a box that turned email sign-in back on is asked again when Account opens again', async ({ page, box }) => {
    box.emailDoor = false;
    const app = await boot(page, box);
    await app.sidebarButton('Account').click();
    const start = dialogTitled(page, 'Sign in');
    await expect(start.getByRole('button', { name: 'Continue with Google', exact: true })).toBeVisible();
    await expect(start.getByRole('textbox', { name: 'Email address', exact: true })).toHaveCount(0);
    await page.keyboard.press('Escape');
    await expect(start).toBeHidden();

    box.emailDoor = true;
    // An answer a few seconds old is reused; an older one is asked for again.
    await page.waitForTimeout(5_500);
    await app.sidebarButton('Account').click();
    await expect(start.getByRole('textbox', { name: 'Email address', exact: true })).toBeVisible();
  });

  test('a GitHub attempt that does not connect keeps the ended email sign-in, and one that connects ends it', async ({ page, box, isDesktop }) => {
    test.skip(isDesktop, 'the GitHub token field is only in the web build');
    await githubWithToken(page);
    await seedStorage(page, { [LAPSED_KEY]: { email: 'sam@example.com', accountId: VIEWER.id, name: 'Sam Rivera' } });
    box.answer('POST /auth/github', { status: 200, body: { token: 'tok-octo', record: { ...VIEWER, id: 'uoctocat0000000', name: 'Octo Cat' } } });

    const app = await boot(page, box);
    await app.sidebarButton('Account').click();
    const start = dialogTitled(page, 'Sign in');
    const address = start.getByRole('textbox', { name: 'Email address', exact: true });
    await expect(start).toContainText('Your sign-in ended. Sign in again to see your cloud projects');
    await expect(address).toHaveValue('sam@example.com');

    const tokenField = start.getByLabel('GitHub token', { exact: true });
    const openTokenField = async () => {
      const link = start.getByRole('button', { name: 'Use a GitHub access token', exact: true });
      if (await link.isVisible()) await link.click();
      else await start.getByRole('button', { name: /^Continue with GitHub/ }).click();
      await expect(tokenField).toBeVisible();
    };

    // A token GitHub turns down connects nothing, so nothing is forgotten.
    await openTokenField();
    await tokenField.fill('bad-token');
    await tokenField.press('Enter');
    await expect(page.getByText('Could not connect to GitHub', { exact: true })).toBeVisible();
    expect(await stored(page, LAPSED_KEY)).not.toBeNull();

    // The close button, as Escape would close the toast above the dialog first.
    await start.getByRole('button', { name: 'Close', exact: true }).click();
    await expect(start).toBeHidden();
    await app.sidebarButton('Account').click();
    await expect(start).toContainText('Your sign-in ended. Sign in again to see your cloud projects');
    await expect(address).toHaveValue('sam@example.com');
    expect(box.callsTo('POST /auth/github')).toHaveLength(0);

    // A token that connects is the person choosing GitHub: the ended email
    // sign-in goes, and the box signs in GitHub's account at once.
    await openTokenField();
    await tokenField.fill('good-token');
    await tokenField.press('Enter');
    await expect(dialogTitled(page, 'Your account')).toContainText('Octo Cat');
    await expect.poll(() => box.callsTo('POST /auth/github').length).toBe(1);
    await expect.poll(async () => (await storedSession(page))?.token).toBe('tok-octo');
    expect(await stored(page, LAPSED_KEY)).toBeNull();
  });

  test.describe('when the server reports email sign-in is disabled', () => {
    test.use({ emailDoor: false });

    test('only Google and GitHub are offered', async ({ app, page, box }) => {
      const dialog = await openSignIn(app, page, box);
      await expect(dialog.getByRole('button', { name: 'Continue with Google', exact: true })).toBeVisible();
      await expect(dialog.getByRole('button', { name: /^Continue with GitHub/ })).toBeVisible();
      // The answer is in; give the screen a moment to act on it before
      // checking that nothing appeared.
      await page.waitForTimeout(1_000);
      await expect(dialog.getByRole('textbox', { name: 'Email address', exact: true })).toHaveCount(0);
      expect(box.callsTo('POST /auth/email/code')).toHaveLength(0);
    });
  });
});
