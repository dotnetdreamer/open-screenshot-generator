// A look a to z at what a store suggests for one word (deepSuggest.ts): the
// texts typed for each script, and how the answers become one list, most
// suggested first.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { deepSteps, deepSuggestions } from '../../src/lib/growth/deepSuggest';

test('a look types the word, the word and a space, then the word and each letter of its alphabet', () => {
  const steps = deepSteps('  Photo  ');
  assert.equal(steps.length, 28);
  assert.deepEqual(steps.slice(0, 4), ['photo', 'photo ', 'photo a', 'photo b']);
  assert.equal(steps[27], 'photo z');
  // Cyrillic and Greek words go through their own letters, digits through a to z.
  assert.deepEqual(deepSteps('фото').slice(2, 4), ['фото а', 'фото б']);
  // All 33 Russian letters: Google Play suggests searches for "фото ё" and "фото ы".
  assert.equal(deepSteps('фото').length, 35);
  for (const letter of ['ё', 'ъ', 'ы', 'ь']) assert.ok(deepSteps('фото', 'RU').includes(`фото ${letter}`), letter);
  // A country whose language writes Cyrillic its own way gets its own letters: Ukrainian "ігри" starts with і.
  const ukrainian = deepSteps('ігри', 'UA');
  assert.equal(ukrainian.length, 35);
  for (const letter of ['ґ', 'є', 'і', 'ї']) assert.ok(ukrainian.includes(`ігри ${letter}`), letter);
  assert.ok(!ukrainian.includes('ігри ы'));
  assert.deepEqual(
    ['BY', 'BG', 'KZ'].map((country) => deepSteps('фото', country).length - 2),
    [32, 30, 42]
  );
  assert.deepEqual(deepSteps('φωτο').slice(2, 3), ['φωτο α']);
  assert.deepEqual(deepSteps('2048').slice(2, 3), ['2048 a']);
  // Scripts with too many letters to type one by one get the word and the word with a space.
  assert.deepEqual(deepSteps('写真'), ['写真', '写真 ']);
  assert.deepEqual(deepSteps('   '), []);
});

test('the answers make one list: each term once at its best place, the top of every letter first, the word itself left out', () => {
  const list = deepSuggestions('photo', [
    { typed: 'photo', terms: ['photo', 'photo editor', 'photoshop'] },
    { typed: 'photo ', terms: ['photo editor', 'photo collage', 'photo album'] },
    { typed: 'photo a', terms: ['photo album', 'photo app', 'photo animator'] },
    { typed: 'photo b', terms: ['photo booth', 'photo editor'] },
  ]);
  assert.deepEqual(
    list.map((entry) => [entry.term, entry.typed, entry.place]),
    [
      ['photo editor', 'photo ', 0],
      ['photo album', 'photo a', 0],
      ['photo booth', 'photo b', 0],
      ['photo collage', 'photo ', 1],
      ['photo app', 'photo a', 1],
      // The store's own place: the word itself took the first.
      ['photoshop', 'photo', 2],
      ['photo animator', 'photo a', 2],
    ]
  );
});
