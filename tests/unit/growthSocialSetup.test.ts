// Ask AI's Social setup (src/lib/growth/setup/assistant.ts, goal 'social'):
// whole conversations against a stand-in browser that holds credentials as
// the driver does, a scripted model and a stand-in Social. The model must
// never see a key, a secret or a token; connecting gets the real values; a
// value the model makes up, or a mark the app doesn't hold, connects nothing.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  assistantGoal,
  assistantSnapshot,
  assistantSocialNetwork,
  configureAssistant,
  configureSocialSetup,
  newConversation,
  sendMessage,
  setAssistantBrowser,
  socialSetupMessage,
  startSocialSetup,
  type AssistantEnv,
  type ChatItem,
  type SetupFacts,
} from '@/lib/growth/setup/assistant';
import type { BrowserPort, BrowserState } from '@/lib/growth/setup/browser';
import { holdCredentials, markOf } from '@/lib/growth/setup/credentials';
import { judgeClick, mayOpen } from '@/lib/growth/setup/policy';
import { networkOf, readAction } from '@/lib/growth/setup/prompt';
import type { ControlDescription, PageSnapshot } from '@/lib/growth/setup/protocol';
import type { SocialSetupPort } from '@/lib/social/setupPort';
import type { ConnectMethod } from '@/lib/social/networks';
import type { NetworkId } from '@/lib/social/types';

const REDIRECT = 'http://127.0.0.1:47823/callback';
const API_KEY = 'xvz1evFS4wEEPTGEFPHBog7Q3';
const API_SECRET = 'L8qq9PZyRg6ieKGEKhZolGC0vJWLw8iEJ88DRdyOg3Kp9mN2z';
const ACCESS_TOKEN = '1234567890-abcDEFghiJKLmnoPQRstuVWXyz0123456789AB';
const ACCESS_SECRET = 'Q7wErTy9UiOp1AsDfGhJkLzXcVbNm2QwErTy8UiOp3AsDf';
const SECRETS = [API_KEY, API_SECRET, ACCESS_TOKEN, ACCESS_SECRET];

type Control = ControlDescription & { onClick?: () => void };

/** A browser whose reads hold credentials back when asked to, as driver.ts does. */
function standInBrowser() {
  const state: BrowserState = { open: false, embedded: true, url: null, title: null, loading: false, blocked: null, refused: null };
  let raw: { url: string; text: string } | null = null;
  let controls = new Map<number, Control>();
  let copied: string[] = [];
  const clicks: number[] = [];
  const holds: boolean[] = [];
  const held = new Map<string, string>();
  const show = (url: string, text: string, list: Array<[number, Control]> = []) => {
    state.url = url;
    raw = { url, text: `Address: ${url}\n${text}` };
    controls = new Map(list);
  };
  const port: BrowserPort = {
    state: () => state,
    subscribe: () => () => undefined,
    open: async (url) => {
      state.open = true;
      state.url = url;
    },
    go: async (url) => {
      state.url = url;
    },
    close: async () => {
      state.open = false;
    },
    settle: async () => null,
    driver: {
      snapshot: async (_max, hold) => {
        holds.push(hold === true);
        if (!raw) return null;
        const text = hold ? holdCredentials(raw.text, held) : raw.text;
        const page: PageSnapshot = { url: raw.url, title: 'Page', text, signIn: false, dialog: false, cut: false };
        return hold ? { ...page, held: Object.fromEntries(held) } : page;
      },
      describe: async (ref) => {
        const control = controls.get(ref);
        return control ? { ...control, ok: true } : { ok: false, error: 'That control is no longer on the page' };
      },
      click: async (ref) => {
        clicks.push(ref);
        controls.get(ref)?.onClick?.();
        return { ok: true };
      },
      type: async () => ({ ok: true }),
      pick: async () => ({ ok: false, error: 'No list here' }),
      scroll: async () => ({ ok: true }),
      point: async () => ({ ok: true }),
      clear: async () => ({ ok: true }),
      copied: async (hold) => {
        const texts = copied.map((text) => (hold ? holdCredentials(text, held) : text));
        copied = [];
        return hold ? { texts, held: Object.fromEntries(held) } : { texts };
      },
    },
  };
  return { port, show, clicks, holds, copy: (text: string) => copied.push(text) };
}

type Script = Array<string | ((prompt: string) => string)>;

function standInGrowth(script: Script) {
  const prompts: string[] = [];
  const systems: string[] = [];
  const saved = { vendor: null as string | null };
  const facts = (): SetupFacts => ({
    appleKey: null,
    appleApps: { names: [], error: null, loading: false },
    vendorNumber: saved.vendor,
    playKey: null,
    reportsUri: null,
    stores: null,
    lastRefresh: null,
    refreshing: false,
  });
  const env: AssistantEnv = {
    reason: null,
    facts,
    numbers: () => null,
    ask: async (system, user) => {
      systems.push(system);
      prompts.push(user);
      const next = script.shift();
      if (next === undefined) return '{"say":"","next":"user"}';
      return typeof next === 'function' ? next(user) : next;
    },
    saveAppleKey: () => undefined,
    saveVendorNumber: (value) => {
      saved.vendor = value;
    },
    savePlayKey: () => undefined,
    setPlayPackage: () => undefined,
    saveReportsUri: () => undefined,
    setStores: () => undefined,
    refresh: async () => ({ appName: 'App', lines: [] }),
  };
  return { env, prompts, systems, saved };
}

function standInSocial(fail?: string) {
  const connects: Array<{ network: NetworkId; method: ConnectMethod; values: Record<string, string> }> = [];
  const signals: Array<AbortSignal | undefined> = [];
  const accounts: Array<{ network: NetworkId; handle: string; signedInHere: boolean }> = [{ network: 'bluesky', handle: 'pebble.bsky.social', signedInHere: true }];
  const port: SocialSetupPort = {
    facts: async () => ({ workspace: 'Launch week', accounts: [...accounts], redirectUri: REDIRECT }),
    connect: async (network, method, values, signal) => {
      connects.push({ network, method, values });
      signals.push(signal);
      if (fail) throw new Error(fail);
      accounts.push({ network, handle: 'ludowala', signedInHere: true });
      return ['ludowala'];
    },
  };
  return { port, connects, signals };
}

async function until(check: () => boolean, what: string): Promise<void> {
  const limit = Date.now() + 3000;
  while (!check()) {
    if (Date.now() > limit) throw new Error(`Timed out waiting for ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

const idle = () => until(() => !assistantSnapshot().running, 'the assistant to finish');
const items = () => assistantSnapshot().items;
const lastOf = <K extends ChatItem['kind']>(kind: K) => [...items()].reverse().find((item) => item.kind === kind) as Extract<ChatItem, { kind: K }> | undefined;
const json = (value: unknown) => JSON.stringify(value);

async function fresh(script: Script, fail?: string) {
  newConversation();
  await idle();
  const browser = standInBrowser();
  const growth = standInGrowth(script);
  const social = standInSocial(fail);
  setAssistantBrowser(browser.port);
  configureSocialSetup(social.port);
  configureAssistant(growth.env);
  return { browser, growth, social };
}

/** Everything that went to the model: each prompt and the instructions. */
const everything = (growth: ReturnType<typeof standInGrowth>) => [...growth.prompts, ...growth.systems].join('\n');
/** Everything on screen in the chat. */
const onScreen = () => JSON.stringify(items());

/** X's Keys and tokens page, as the developer portal shows it once the keys are made. */
function keysPage(browser: ReturnType<typeof standInBrowser>) {
  browser.show(
    'https://developer.x.com/en/portal/projects/1863042183/apps/29191234/keys',
    `# Keys and tokens\nAPI Key ${API_KEY} [4] button "Copy"\nAPI Key Secret ${API_SECRET} [5] button "Copy"\nAccess Token ${ACCESS_TOKEN}\nAccess Token Secret ${ACCESS_SECRET}\n[6] button "Regenerate"`,
    [
      [4, { ok: true, role: 'button', name: 'Copy', onClick: () => browser.copy(API_KEY) }],
      [5, { ok: true, role: 'button', name: 'Copy', onClick: () => browser.copy(API_SECRET) }],
      [6, { ok: true, role: 'button', name: 'Regenerate' }],
    ]
  );
}

test("Social's Set up with AI starts the Social setup on its network, with the network's steps and Social's status", async () => {
  const { growth } = await fresh(['{"say":"Let\'s make your X app.","next":"user"}']);
  startSocialSetup('x');
  await until(() => growth.prompts.length === 1, 'the first prompt');
  await idle();
  assert.equal(assistantGoal(), 'social');
  assert.equal(assistantSocialNetwork(), 'x');
  assert.equal(lastOf('user')?.text, socialSetupMessage('x'));
  assert.equal(socialSetupMessage('x'), 'Help me connect my X account to Social.');
  const [system] = growth.systems;
  assert.match(system, /# Connecting a social account \(the Social setup\)/);
  assert.match(system, /## X\nStart at https:\/\/developer\.x\.com\/en\/portal\/dashboard\./);
  assert.match(system, /Way "keys" \(Your app keys\)\. Fields: apiKey \(API Key\), apiSecret \(API Key Secret, a secret\)/);
  const [prompt] = growth.prompts;
  assert.match(prompt, /SOCIAL SETUP\nConnecting: X\. Its ways: "browser" \(Sign in to X\), "keys" \(Your app keys\), "oauth" \(Sign in with X\)\./);
  // The model asks how Social should post before anything else, and knows the sign-in way needs no fields.
  assert.match(system, /Before anything else, ask them which they want, unless they already said/);
  assert.match(system, /Way "browser" \(Sign in to X\)\. No fields: connect_social_account opens X in a window of the app/);
  assert.match(prompt, /Accounts go into the workspace "Launch week"\./);
  assert.match(prompt, /Connected there now: Bluesky @pebble\.bsky\.social\./);
  assert.ok(prompt.includes(`callback or redirect URL: ${REDIRECT}`));
  // The stores' setup isn't in this job's status.
  assert.doesNotMatch(prompt, /App Store Connect API key:/);
});

test("X's keys on the page reach the model only as marks, Copy needs no yes, and connecting gets the real values", async () => {
  let browser!: ReturnType<typeof standInBrowser>;
  const marks = SECRETS.map(markOf);
  const { growth, social, browser: made } = await fresh([
    json({ say: '', actions: [{ do: 'open', url: 'https://developer.x.com/en/portal/dashboard' }], next: 'continue' }),
    () => {
      keysPage(browser);
      return json({ say: 'Copying the key.', actions: [{ do: 'click', ref: 4 }], next: 'continue' });
    },
    json({
      say: 'Connecting your account now.',
      actions: [{ do: 'connect_social_account', network: 'x', method: 'keys', fields: { apiKey: marks[0], apiSecret: `credential ${/credential ([0-9a-f]{8})/.exec(marks[1])![1]}`, accessToken: marks[2], accessSecret: marks[3] } }],
      next: 'continue',
    }),
    '{"say":"X is connected to Social.","next":"user"}',
  ]);
  browser = made;
  startSocialSetup('x');
  await until(() => growth.prompts.length === 4, 'four prompts');
  await idle();
  // Every read of the browser in this job asked it to hold credentials.
  assert.ok(browser.holds.length > 0 && browser.holds.every(Boolean));
  // The Copy button went without a yes.
  assert.deepEqual(browser.clicks, [4]);
  assert.equal(items().some((item) => item.kind === 'approval'), false);
  // The real values went to Social's connect, and nothing else did.
  assert.deepEqual(social.connects, [{ network: 'x', method: 'keys', values: { apiKey: API_KEY, apiSecret: API_SECRET, accessToken: ACCESS_TOKEN, accessSecret: ACCESS_SECRET } }]);
  for (const secret of SECRETS) {
    assert.ok(!everything(growth).includes(secret), `${secret.slice(0, 8)} reached the model`);
    assert.ok(!onScreen().includes(secret), `${secret.slice(0, 8)} is on screen in the chat`);
  }
  // What the model read had the marks, with the labels beside them: the keys page shows from the third prompt.
  assert.ok(growth.prompts[2].includes(`API Key ${marks[0]}`));
  assert.ok(growth.prompts[2].includes(`Access Token Secret ${marks[3]}`));
  assert.ok(growth.prompts[2].includes(`The page copied: ${marks[0]}`));
  assert.match(growth.prompts[3], /connect_social_account: connected @ludowala on X\. It is in Social now\./);
  const saved = lastOf('saved');
  assert.deepEqual([saved?.title, saved?.detail], ['X is connected to Social', '@ludowala']);
});

test('signing in to X in a window of the app: the model asks which way, then connects with no fields and the conversation can stop the wait', async () => {
  const { growth, social } = await fresh([
    '{"say":"Do you want to sign in to X in a window of the app, which is free, or use the X API with a developer app?","next":"user"}',
    json({ say: 'A window is opening. Sign in to X there.', actions: [{ do: 'connect_social_account', network: 'x', method: 'browser', fields: {} }], next: 'continue' }),
    '{"say":"X is connected to Social.","next":"user"}',
  ]);
  startSocialSetup('x');
  await until(() => growth.prompts.length === 1, 'the first prompt');
  await idle();
  // start_social_setup told the model to ask, and the question is the first answer.
  assert.match(lastOf('assistant')?.text ?? '', /sign in to X in a window of the app/);
  sendMessage('Sign in, please. I have no developer account.');
  await until(() => growth.prompts.length === 3, 'three prompts');
  await idle();
  assert.deepEqual(social.connects, [{ network: 'x', method: 'browser', values: {} }]);
  // The conversation's own stop reaches the sign-in, so stopping closes the X window.
  assert.ok(social.signals[0] instanceof AbortSignal);
  const step = [...items()].reverse().find((item) => item.kind === 'step');
  assert.equal(step && 'text' in step ? step.text : '', 'Connecting X. Sign in to X in the window that opened');
  assert.match(growth.prompts[2], /connect_social_account: connected @ludowala on X\. It is in Social now\./);
});

test('a key the model makes up, a mark the app does not hold, or a missing field connects nothing', async () => {
  let browser!: ReturnType<typeof standInBrowser>;
  const made = 'Zx9Yw8Vu7Ts6Rq5Po4Nm3Lk2Ji1Hg';
  const { growth, social, browser: stand } = await fresh([
    json({ actions: [{ do: 'open', url: 'https://developer.x.com/en/portal/dashboard' }], next: 'continue' }),
    () => {
      keysPage(browser);
      return json({ actions: [{ do: 'connect_social_account', network: 'x', method: 'keys', fields: { apiKey: made, apiSecret: markOf(API_SECRET), accessToken: markOf(ACCESS_TOKEN), accessSecret: markOf(ACCESS_SECRET) } }], next: 'continue' });
    },
    json({ actions: [{ do: 'connect_social_account', network: 'x', method: 'keys', fields: { apiKey: markOf(API_KEY), apiSecret: 'credential 0badc0de', accessToken: markOf(ACCESS_TOKEN), accessSecret: markOf(ACCESS_SECRET) } }], next: 'continue' }),
    json({ actions: [{ do: 'connect_social_account', network: 'x', method: 'keys', fields: { apiKey: markOf(API_KEY), apiSecret: markOf(API_SECRET), accessToken: markOf(ACCESS_TOKEN) } }], next: 'continue' }),
    json({ actions: [{ do: 'connect_social_account', network: 'x', method: 'password', fields: {} }], next: 'continue' }),
    '{"say":"Let me look again.","next":"user"}',
  ]);
  browser = stand;
  startSocialSetup('x');
  await until(() => growth.prompts.length === 6, 'six prompts');
  await idle();
  assert.deepEqual(social.connects, []);
  assert.match(growth.prompts[2], /connect_social_account: the API Key given is not on any page you read or in the developer's messages/);
  assert.match(growth.prompts[3], /connect_social_account: apiSecret names credential 0badc0de, which the app doesn't hold/);
  assert.match(growth.prompts[4], /connect_social_account: Access Token Secret \(accessSecret\) is missing\./);
  assert.match(growth.prompts[5], /connect_social_account: X connects by "browser" or "keys" or "oauth"\./);
});

test('a key pasted into the chat is held: the chat and the model show its mark, and a connect can use it', async () => {
  const token = `EAAB${'ZCq8mWxY3k'.repeat(18)}ZDZD`;
  const { growth, social } = await fresh([
    '{"say":"Paste the token when you have it.","next":"user"}',
    (prompt) => {
      const mark = /\[credential [0-9a-f]{8}, \d+ characters\]/.exec(prompt)![0];
      return json({ actions: [{ do: 'connect_social_account', network: 'facebook', method: 'token', fields: { token: mark } }], next: 'continue' });
    },
    '{"say":"Your Pages are connected.","next":"user"}',
  ]);
  startSocialSetup('facebook');
  await until(() => growth.prompts.length === 1, 'the first prompt');
  await idle();
  sendMessage(`here it is: ${token}`);
  await until(() => growth.prompts.length === 3, 'three prompts');
  await idle();
  assert.equal(lastOf('user')?.text, `here it is: ${markOf(token)}`);
  assert.ok(!everything(growth).includes(token));
  assert.ok(!onScreen().includes(token));
  assert.deepEqual(social.connects.map((entry) => entry.values), [{ token }]);
});

test("a network's refusal reaches the model with any key in it held back", async () => {
  const token = `EAAB${'ZCq8mWxY3k'.repeat(18)}ZDZD`;
  const { growth } = await fresh(
    [
      (prompt) => json({ actions: [{ do: 'connect_social_account', network: 'facebook', method: 'token', fields: { token: /\[credential [0-9a-f]{8}, \d+ characters\]/.exec(prompt)![0] } }], next: 'continue' }),
      '{"say":"Facebook turned the token down.","next":"user"}',
    ],
    `Invalid OAuth access token ${token} (code 190)`
  );
  startSocialSetup('facebook');
  // Pasted before the first answer: the first prompt has its mark.
  sendMessage(`My token: ${token}`);
  await until(() => growth.prompts.length >= 2, 'two prompts');
  await idle();
  assert.ok(!everything(growth).includes(token));
  assert.match(growth.prompts.at(-1)!, /connect_social_account: Facebook did not connect: Invalid OAuth access token \[credential [0-9a-f]{8}, 188 characters\] \(code 190\)/);
  assert.equal(lastOf('step')?.state, 'failed');
});

test('asked in a store conversation, the model moves it to the Social setup, after which store actions are refused', async () => {
  const { growth } = await fresh([
    json({ say: "Sure, let's connect LinkedIn.", actions: [{ do: 'start_social_setup', network: 'LinkedIn' }], next: 'continue' }),
    json({ actions: [{ do: 'save_vendor_number', value: '85012345' }], next: 'continue' }),
    '{"say":"Open your LinkedIn app first.","next":"user"}',
  ]);
  sendMessage('Help me set up my LinkedIn account');
  await until(() => growth.prompts.length === 3, 'three prompts');
  await idle();
  assert.equal(assistantGoal(), 'social');
  assert.equal(assistantSocialNetwork(), 'linkedin');
  assert.doesNotMatch(growth.systems[0], /# Connecting a social account/);
  assert.match(growth.systems[1], /# Connecting a social account/);
  assert.match(growth.prompts[1], /start_social_setup: this conversation now connects LinkedIn to Social/);
  assert.match(growth.prompts[2], /save_vendor_number: refused\. This job connects a social account to Social/);
  assert.equal(growth.saved.vendor, null);
  assert.equal(lastOf('notice')?.text, 'Setting up LinkedIn for Social');
});

test('New chat forgets the held credentials: a mark from before connects nothing', async () => {
  const { growth, social } = await fresh(['{"say":"Got it.","next":"user"}']);
  startSocialSetup('x');
  sendMessage(`secret ${API_SECRET}`);
  await until(() => growth.prompts.length >= 1, 'a prompt');
  await idle();
  const again = await fresh([
    json({ actions: [{ do: 'connect_social_account', network: 'x', method: 'keys', fields: { apiKey: markOf(API_KEY), apiSecret: markOf(API_SECRET), accessToken: markOf(ACCESS_TOKEN), accessSecret: markOf(ACCESS_SECRET) } }], next: 'continue' }),
    '{"say":"I need the keys again.","next":"user"}',
  ]);
  startSocialSetup('x');
  await until(() => again.growth.prompts.length === 2, 'two prompts');
  await idle();
  assert.deepEqual([...social.connects, ...again.social.connects], []);
  assert.match(again.growth.prompts[1], /which the app doesn't hold/);
});

test('the Social setup asks before every button but Copy, and never presses Regenerate; its sites open, the networks themselves do not', () => {
  const social = { strict: true, copyFree: true, role: 'button' };
  assert.deepEqual(judgeClick('Copy', false, social), { kind: 'free' });
  assert.deepEqual(judgeClick('Copy API Key', false, social), { kind: 'free' });
  assert.equal(judgeClick('Copy invite link', false, social).kind, 'ask');
  assert.equal(judgeClick('Regenerate', false, social).kind, 'never');
  assert.equal(judgeClick('Revoke', false, social).kind, 'never');
  assert.equal(judgeClick('Create App', false, social).kind, 'ask');
  assert.equal(judgeClick('Next', false, { ...social, role: 'link' }).kind, 'ask');
  assert.equal(judgeClick('Settings', false, social).kind, 'ask');
  assert.equal(judgeClick('Close', false, social).kind, 'free');
  // Copy asks in the other jobs, as it always did.
  assert.equal(judgeClick('Copy', false, { strict: true, role: 'button' }).kind, 'ask');
  for (const address of ['https://developer.x.com/en/portal/dashboard', 'https://www.linkedin.com/developers/apps', 'https://developers.facebook.com/tools/explorer/', 'https://developers.tiktok.com/apps', 'https://developers.pinterest.com/apps/', 'https://bsky.app/settings/app-passwords']) {
    assert.equal(mayOpen(address), true, address);
  }
  for (const address of ['https://x.com/messages', 'https://www.facebook.com/', 'https://developer.x.com.evil.example/']) assert.equal(mayOpen(address), false, address);
});

test("the model's Social actions are read strictly: networks by id or name, Twitter as X, fields as short strings", () => {
  assert.equal(networkOf('Twitter'), 'x');
  assert.equal(networkOf('LinkedIn'), 'linkedin');
  assert.equal(networkOf('youtube'), 'youtube');
  assert.equal(networkOf('myspace'), null);
  assert.deepEqual(readAction({ do: 'start_social_setup', network: 'X' }), { do: 'start_social_setup', network: 'x' });
  assert.equal(readAction({ do: 'start_social_setup', network: 'friendster' }), null);
  assert.equal(readAction({ do: 'connect_social_account', network: 'x', method: 'magic', fields: {} }), null);
  assert.deepEqual(readAction({ do: 'connect_social_account', network: 'bluesky', method: 'password', fields: { handle: ' pebble.bsky.social ', password: 'credential 1a2b3c4d', 'bad key': 'x', extra: 42 } }), {
    do: 'connect_social_account',
    network: 'bluesky',
    method: 'password',
    fields: { handle: 'pebble.bsky.social', password: 'credential 1a2b3c4d' },
  });
});
