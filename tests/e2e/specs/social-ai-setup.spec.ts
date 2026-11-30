import { test, expect } from '../fixtures/test';
import { driverSource } from '../helpers/growthBrowser';
import { openSocial, section, socialRows } from '../helpers/social';
import { markOf } from '../../../src/lib/growth/setup/credentials';

// Social's "Set up with AI" (SocialAccounts.tsx): Ask AI's Social setup opens
// the network's developer site in the browser beside the chat, catches the
// keys on the page without the AI ever reading them, and connects the account
// to Social. The desktop harness stands a frame in for the browser and runs
// the real driver in it; the AI's answers are scripted, one per prompt, and
// X's API is a stand-in.

const CLAUDE_READY = {
  found: true,
  path: '/Users/e2e/.local/bin/claude',
  version: '2.1.285 (Claude Code)',
  loggedIn: true,
  authMethod: 'claude.ai',
  subscriptionType: 'max',
};

const X_KEYS_URL = 'https://developer.x.com/en/portal/projects/1863042183/apps/29191234/keys';
// Shaped as X issues them; made up.
const API_KEY = 'xvz1evFS4wEEPTGEFPHBog7Q3';
const API_SECRET = 'L8qq9PZyRg6ieKGEKhZolGC0vJWLw8iEJ88DRdyOg3Kp9mN2z';
const ACCESS_TOKEN = '1234567890-abcDEFghiJKLmnoPQRstuVWXyz0123456789AB';
const ACCESS_SECRET = 'Q7wErTy9UiOp1AsDfGhJkLzXcVbNm2QwErTy8UiOp3AsDf';
const SECRETS = [API_KEY, API_SECRET, ACCESS_TOKEN, ACCESS_SECRET];

/** X's Keys and tokens page once the keys are made: [1] and [2] copy, [3] makes new ones. */
const KEYS_PAGE = `<!doctype html><html><head><title>Keys and tokens</title></head><body>
  <h1>Keys and tokens</h1>
  <p>API Key <span>${API_KEY}</span> <button type="button" onclick="navigator.clipboard.writeText('${API_KEY}').catch(() => {})">Copy</button></p>
  <p>API Key Secret <span>${API_SECRET}</span> <button type="button" onclick="navigator.clipboard.writeText('${API_SECRET}').catch(() => {})">Copy</button></p>
  <p>Access Token <span>${ACCESS_TOKEN}</span></p>
  <p>Access Token Secret <span>${ACCESS_SECRET}</span></p>
  <button type="button">Regenerate</button>
</body></html>`;

const answer = (value: unknown) => JSON.stringify(value);

const SCRIPT = [
  answer({ say: "I'll open your X app's keys.", actions: [{ do: 'open', url: X_KEYS_URL }], next: 'continue' }),
  answer({ say: '', actions: [{ do: 'click', ref: 1 }], next: 'continue' }),
  answer({
    say: 'Connecting your X account now.',
    actions: [
      {
        do: 'connect_social_account',
        network: 'x',
        method: 'keys',
        fields: { apiKey: markOf(API_KEY), apiSecret: markOf(API_SECRET), accessToken: markOf(ACCESS_TOKEN), accessSecret: markOf(ACCESS_SECRET) },
      },
    ],
    next: 'continue',
  }),
  answer({ say: 'Your X account is in Social now. Want to connect another network?', next: 'user' }),
  answer({ say: '', next: 'user' }),
];

/** X's own answer about the account the keys belong to. */
const X_ME = {
  match: '^GET https://api\\.x\\.com/2/users/me',
  body: JSON.stringify({ data: { id: '1612345678901234567', username: 'ludowala', name: 'Ludo Wala', public_metrics: { followers_count: 42 } } }),
};

test.describe("Social's Set up with AI", () => {
  test('is on the desktop only: the web has no browser for it', async ({ app, page, isDesktop }) => {
    test.skip(isDesktop, 'The web build is the one without it');
    const view = await openSocial(page, app);
    await section(view, 'Accounts').click();
    await expect(view.getByRole('heading', { name: 'Accounts' })).toBeVisible();
    await expect(view.getByRole('button', { name: 'Set up with AI' })).toHaveCount(0);
  });

  test.describe('on the desktop, with Claude Code signed in', () => {
    test.skip(({ isDesktop }) => !isDesktop, 'The browser beside the chat is part of the desktop app');
    test.use({
      tauriConfig: {
        http: [X_ME],
        responses: { abs_claude_detect: CLAUDE_READY, abs_claude_prompt: { __sequence: [...SCRIPT] } },
        growthPages: { [X_KEYS_URL]: KEYS_PAGE },
        growthDriver: driverSource(),
      },
    });

    test("X's keys are caught on the page, the AI reads only their marks, and the account is connected to Social", async ({ app, page, tauri }) => {
      const social = await openSocial(page, app);
      await section(social, 'Accounts').click();
      await social.getByRole('button', { name: 'Connect X' }).click();
      await page.getByRole('dialog').getByRole('button', { name: 'Let AI walk me through it' }).click();

      // Ask AI, on the Social setup for X, with the browser beside the chat.
      const ask = page.getByTestId('growth-ask');
      await expect(ask.getByText('Help me connect my X account to Social.')).toBeVisible();
      await expect(page.getByTestId('growth-browser-address')).toContainText('developer.x.com');
      // A Copy button changes nothing in the account: pressed without asking.
      await expect(ask.getByText('Clicked "Copy"').first()).toBeVisible();
      await expect(ask.getByText('X is connected to Social')).toBeVisible();
      await expect(ask.getByText('@ludowala').first()).toBeVisible();
      await expect(ask.getByText(/^Can I press/)).toHaveCount(0);
      // The Social setup takes no key files.
      await expect(ask.getByRole('button', { name: 'Add a key file' })).toHaveCount(0);

      // No prompt carried a key; the page reached the AI with marks in their place.
      const prompts = (await tauri.callsTo('abs_claude_prompt')).map((call) => call.args as { system: string; prompt: string });
      expect(prompts.length).toBeGreaterThanOrEqual(4);
      for (const { system, prompt } of prompts) {
        for (const secret of SECRETS) {
          expect(system).not.toContain(secret);
          expect(prompt).not.toContain(secret);
        }
      }
      expect(prompts[1].prompt).toContain(`API Key ${markOf(API_KEY)}`);
      expect(prompts[2].prompt).toContain(`The page copied: ${markOf(API_KEY)}`);
      expect(prompts[0].system).toContain('# Connecting a social account (the Social setup)');
      // Nor did the chat on screen.
      for (const secret of SECRETS) await expect(ask.getByText(secret)).toHaveCount(0);

      // X was asked with the real keys, signed as OAuth 1.0a asks.
      const requests = await page.evaluate(() => (window as unknown as { __E2E_TAURI__: { httpRequests: Array<{ url: string; headers: Record<string, string> }> } }).__E2E_TAURI__.httpRequests);
      const me = requests.find((request) => request.url.startsWith('https://api.x.com/2/users/me'));
      expect(me?.headers.authorization).toContain(`oauth_consumer_key="${API_KEY}"`);
      expect(me?.headers.authorization).toContain(`oauth_token="${encodeURIComponent(ACCESS_TOKEN)}"`);

      // The account is in Social, with its sign-in on this computer.
      const accounts = await socialRows<{ network: string; handle: string }>(page, 'accounts');
      expect(accounts.map((account) => [account.network, account.handle])).toEqual([['x', 'ludowala']]);
      expect(await socialRows(page, 'secrets')).toHaveLength(1);
      expect(await tauri.unhandled()).toEqual([]);
    });
  });
});
