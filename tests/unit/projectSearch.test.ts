// The account dialog's search finds a saved project when every word typed is
// somewhere in its name, in any order, with case and accents ignored.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { nameMatches, searchWords } from '@/lib/projectSearch';

const NAMES = [
  'Longcord App Store (Mac)',
  'Longcord App Store (iPad 13")',
  'Longcord App Store (6.3")',
  'Kanche App Store iPad 13 (app in use)',
  'Café Menu',
];

function find(query: string): string[] {
  const words = searchWords(query);
  return NAMES.filter((name) => nameMatches(name, words));
}

test('every word has to be in the name, in any order', () => {
  assert.deepEqual(find('longcord mac'), ['Longcord App Store (Mac)']);
  assert.deepEqual(find('mac longcord'), ['Longcord App Store (Mac)']);
  assert.deepEqual(find('ipad 13'), ['Longcord App Store (iPad 13")', 'Kanche App Store iPad 13 (app in use)']);
  assert.deepEqual(find('6.3'), ['Longcord App Store (6.3")']);
  assert.deepEqual(find('longcord kanche'), []);
});

test('case, accents and extra spaces make no difference', () => {
  assert.deepEqual(find('LONGCORD   MAC'), ['Longcord App Store (Mac)']);
  assert.deepEqual(find('cafe'), ['Café Menu']);
  assert.deepEqual(find('CAFÉ'), ['Café Menu']);
  assert.deepEqual(find('  kanche  '), ['Kanche App Store iPad 13 (app in use)']);
});

test('a search of nothing but spaces has no words and matches every name', () => {
  assert.deepEqual(searchWords('   '), []);
  assert.deepEqual(find(''), NAMES);
  assert.deepEqual(find(' \t '), NAMES);
});

test('part of a word is enough', () => {
  assert.deepEqual(find('long'), NAMES.slice(0, 3));
  assert.deepEqual(find('in use'), ['Kanche App Store iPad 13 (app in use)']);
});
