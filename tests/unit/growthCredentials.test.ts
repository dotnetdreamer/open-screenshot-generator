// The keys and tokens Ask AI's Social setup holds back from the model
// (src/lib/growth/setup/credentials.ts): each network's own shapes are held
// whole, words, handles, addresses and dates stay readable, and a mark is
// the same for the same value wherever it shows.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CREDENTIAL_MARK, credentialId, holdCredentials, looksLikeCredential, markOf } from '@/lib/growth/setup/credentials';

// Shapes as the networks issue them; the values are made up.
const X_API_KEY = 'xvz1evFS4wEEPTGEFPHBog7Q3';
const X_API_SECRET = 'L8qq9PZyRg6ieKGEKhZolGC0vJWLw8iEJ88DRdyOg3Kp9mN2z';
const X_ACCESS_TOKEN = '1234567890-abcDEFghiJKLmnoPQRstuVWXyz0123456789AB';
const X_BEARER = 'AAAAAAAAAAAAAAAAAAAAAMLheAAAAAAA0%2BuSeid%2BULvsea4JtiGRiSDSJSI%3DEUifiRBkKG5E2XzMDjRfl76ZC9Ub0wnz4XsNiRVBChTYbJcE3F';
const LINKEDIN_TOKEN = `AQV${'x7Kd9Lm2Pq'.repeat(30)}Zz`;
const FACEBOOK_TOKEN = `EAAB${'ZCq8mWxY3k'.repeat(18)}ZDZD`;
const APP_PASSWORD = 'k3qa-w7xp-2mfd-rr9c';
const GOOGLE_SECRET = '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';
const PINTEREST_TOKEN = `pina_${'AMA3XWYXACL'.repeat(8)}`;
const APP_SECRET = '3f2b8c9d4e5f6a7b8c9d0e1f2a3b4c5d';

test("each network's keys and tokens are held whole, and only a mark is left in the text", () => {
  for (const value of [X_API_KEY, X_API_SECRET, X_ACCESS_TOKEN, X_BEARER, LINKEDIN_TOKEN, FACEBOOK_TOKEN, APP_PASSWORD, GOOGLE_SECRET, PINTEREST_TOKEN, APP_SECRET]) {
    const held = new Map<string, string>();
    const text = holdCredentials(`API Key Secret ${value} [12] button "Copy"`, held);
    assert.ok(!text.includes(value), `${value.slice(0, 12)} stayed in the text`);
    assert.equal(text, `API Key Secret ${markOf(value)} [12] button "Copy"`);
    assert.deepEqual([...held.values()], [value]);
  }
});

test('a key at the end of a sentence, in quotes or in a box value is held without the punctuation around it', () => {
  const held = new Map<string, string>();
  const text = holdCredentials(`Your token is ${FACEBOOK_TOKEN}. [3] textbox "Access Token" value="${X_ACCESS_TOKEN}"`, held);
  assert.ok(!text.includes(FACEBOOK_TOKEN) && !text.includes(X_ACCESS_TOKEN));
  assert.deepEqual([...held.values()].sort(), [FACEBOOK_TOKEN, X_ACCESS_TOKEN].sort());
  assert.match(text, /\.\s\[3\] textbox "Access Token" value="\[credential [0-9a-f]{8}, \d+ characters\]"$/);
});

test('words, handles, host names, paths, dates, plain numbers and short codes stay readable', () => {
  const readable = [
    'Generate API Key and Secret',
    'someone2.bsky.social',
    'developer.x.com',
    'console.cloud.google.com',
    'en/portal/projects/1863042/apps',
    '2026-11-30T15:43:27.436Z',
    '1234567890123456',
    'OpenScreenshotGenerator',
    'w_member_social',
    'pages_manage_posts',
  ];
  for (const text of readable) {
    const held = new Map<string, string>();
    assert.equal(holdCredentials(text, held), text, text);
    assert.equal(held.size, 0, text);
  }
});

test('an address stays readable, and only a value named like a token in it is held', () => {
  const held = new Map<string, string>();
  const address = `Address: https://developers.facebook.com/tools/debug/accesstoken/?access_token=${FACEBOOK_TOKEN}&version=v21.0`;
  const text = holdCredentials(address, held);
  assert.equal(text, `Address: https://developers.facebook.com/tools/debug/accesstoken/?access_token=${markOf(FACEBOOK_TOKEN)}&version=v21.0`);
  assert.deepEqual([...held.values()], [FACEBOOK_TOKEN]);
  // An address with ids in its path is left as it is.
  const portal = 'Address: https://developer.x.com/en/portal/projects/1863042183/apps/29191234/keys';
  assert.equal(holdCredentials(portal, new Map()), portal);
});

test('a mark is the same for the same value on every page, says only its length, and is never marked again', () => {
  const held = new Map<string, string>();
  const first = holdCredentials(`key ${X_API_SECRET}`, held);
  const second = holdCredentials(`copied ${X_API_SECRET}`, held);
  assert.equal(first.slice(4), second.slice(7));
  assert.equal(held.size, 1);
  assert.match(first, /^key \[credential [0-9a-f]{8}, 49 characters\]$/);
  assert.equal(holdCredentials(first, held), first);
  assert.equal(Array.from(first.matchAll(CREDENTIAL_MARK)).length, 1);
});

test('the model names a mark whole or by its id; anything else is no mark', () => {
  const mark = markOf(X_API_KEY);
  const id = /credential ([0-9a-f]{8})/.exec(mark)![1];
  assert.equal(credentialId(mark), id);
  assert.equal(credentialId(`credential ${id}`), id);
  assert.equal(credentialId(` [credential ${id.toUpperCase()}] `), id);
  assert.equal(credentialId(X_API_KEY), null);
  assert.equal(credentialId(`my key is credential ${id}`), null);
  assert.equal(credentialId('credential 12345'), null);
});

test('what counts as a key: letters and digits together, or long and mixed case; app passwords by their shape', () => {
  assert.equal(looksLikeCredential('abcd1234efgh5678'), true);
  assert.equal(looksLikeCredential('abcd1234efgh567'), false);
  assert.equal(looksLikeCredential('ThisIsALongMixedCaseKeyWithoutDigits'), true);
  assert.equal(looksLikeCredential('alllowercasewordswithoutdigitsatall'), false);
  assert.equal(looksLikeCredential('abcd-efgh-ijkl-mnop'), true);
  assert.equal(looksLikeCredential('69a6de70-03db-47e3-e053-5b8c7c11a4d1'), true);
});
