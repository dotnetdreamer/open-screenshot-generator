// Social: Write with AI's prompts, and reading the AI's answer back.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { captionPrompt, cleanCaption, networkPrompt, overLimit, projectWords, readNetworkCaptions, sharedLimit } from '@/lib/social/aiWriting';

const brief = { about: 'A new dark mode', appName: 'Pebble Notes', projectWords: ['Notes that sync'], networks: ['x', 'linkedin'] as Array<'x' | 'linkedin'>, caption: '' };

test('the caption prompt names the app, the brief and the tightest limit', () => {
  const prompt = captionPrompt(brief);
  assert.match(prompt.user, /Pebble Notes/);
  assert.match(prompt.user, /A new dark mode/);
  assert.match(prompt.user, /Notes that sync/);
  assert.match(prompt.user, /under 280 characters/);
  assert.match(prompt.system, /caption only/);
  assert.match(captionPrompt({ ...brief, caption: 'Old words' }).user, /Make the caption better/);
  assert.equal(sharedLimit([]), 280);
  assert.equal(sharedLimit(['linkedin', 'threads']), 500);
});

test('the per-network prompt asks for JSON with each network and its limit', () => {
  const prompt = networkPrompt(brief);
  assert.match(prompt.system, /"captions"/);
  assert.match(prompt.user, /- x: under 280 characters/);
  assert.match(prompt.user, /- linkedin: under 3000 characters, the first 210 show before "more"/);
});

test('a caption comes back without fences, labels, quotes or dashes', () => {
  assert.equal(cleanCaption('```\nDark mode is here\n```'), 'Dark mode is here');
  assert.equal(cleanCaption('Caption: Dark mode is here'), 'Dark mode is here');
  assert.equal(cleanCaption('\u{201C}Dark mode is here\u{201D}'), 'Dark mode is here');
  assert.equal(cleanCaption('"Dark mode is here"'), 'Dark mode is here');
  assert.equal(cleanCaption('Dark mode \u{2014} finally'), 'Dark mode, finally');
});

test('captions per network are read from JSON inside other words, and only for the networks asked', () => {
  const answer = 'Here you go:\n```json\n{"captions": {"x": "Short one", "linkedin": "A longer story", "tiktok": "not asked"}}\n```';
  assert.deepEqual(readNetworkCaptions(answer, ['x', 'linkedin']), { x: 'Short one', linkedin: 'A longer story' });
  assert.equal(readNetworkCaptions('no json here', ['x']), null);
  assert.equal(readNetworkCaptions('{"captions": {}}', ['x']), null);
  assert.equal(readNetworkCaptions('{broken', ['x']), null);
  assert.deepEqual(overLimit({ x: 'a'.repeat(281), linkedin: 'fine' }), ['x']);
});

test('the words on the artboards: text layers once, longest first, markup gone', () => {
  const words = projectWords([
    { elements: [{ type: 'text', content: 'Notes that <b>sync</b>' }, { type: 'image', content: 'x' }, { type: 'text', content: 'Hi' }] },
    { elements: [{ type: 'text', content: 'Notes that sync' }, { type: 'text', content: 'Write anywhere, find everything' }] },
  ]);
  assert.deepEqual(words, ['Write anywhere, find everything', 'Notes that sync']);
});
