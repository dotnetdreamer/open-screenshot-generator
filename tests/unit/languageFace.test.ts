// The face a text layer is drawn in when a project shows another language. One
// with a script of its own gets a family that has its letters, and words that
// are the same as in the base copy keep the face they have there.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { detachProperty, projectArtboards, resolveElementForLocale, unprojectArtboards } from '@/lib/i18n/project';
import { getRecommendedFontForLanguage } from '@/lib/fontLanguageMatcher';
import type { ArtboardState, ElementLocaleOverride, LocaleEntry, TextElementProps } from '@/types/artboard';

const text = (content: string, extra: Partial<TextElementProps> = {}): TextElementProps => ({
  id: 't',
  type: 'text',
  position: { x: 0, y: 0 },
  size: { width: 900, height: 300 },
  rotation: 0,
  scale: 1,
  content,
  fontSize: 60,
  color: '#FFFFFF',
  fontFamily: 'Pacifico',
  ...extra,
});

const faceIn = (code: string, base: string, ov: ElementLocaleOverride, entry: Partial<LocaleEntry> = {}) =>
  (resolveElementForLocale(text(base), ov, { code, ...entry }) as TextElementProps).fontFamily;

test('a translation in a script of its own is drawn in a family that has its letters', () => {
  const japanese = getRecommendedFontForLanguage('ja');
  assert.ok(japanese && japanese !== 'Pacifico');
  assert.equal(faceIn('ja', 'Habit Garden', { content: '習慣の庭' }), japanese);
  assert.equal(faceIn('ja', 'Habit Garden', { content: 'Habit の庭' }), japanese);
  // Unless the project or the layer says otherwise.
  assert.equal(faceIn('ja', 'Habit Garden', { content: '習慣の庭' }, { autoFont: false }), 'Pacifico');
  assert.equal(faceIn('ja', 'Habit Garden', { content: '習慣の庭', detached: ['fontFamily'], fontFamily: 'Kaisei Decol' }), 'Kaisei Decol');
});

test('an app name that stays the same keeps its own face, however it is broken over lines', () => {
  for (const code of ['ja', 'ar-SA', 'ru', 'hi', 'th', 'zh-Hans']) {
    assert.equal(faceIn(code, 'Habit Garden', { content: 'Habit Garden' }), 'Pacifico', code);
    assert.equal(faceIn(code, 'Habit Garden', { content: 'Habit\nGarden ' }), 'Pacifico', code);
    // Another word in the same letters is a translation like any other.
    assert.equal(faceIn(code, 'Habit Garden', { content: 'Habit Garden Pro' }), getRecommendedFontForLanguage(code) ?? 'Pacifico', code);
  }
});

test('the same Han characters are drawn the way each language draws them', () => {
  const simplified = getRecommendedFontForLanguage('zh-Hans');
  assert.ok(simplified && simplified !== 'Pacifico');
  assert.equal(faceIn('zh-Hans', '直感', { content: '直感' }), simplified);
  // Kana alone has one way to be drawn.
  assert.equal(faceIn('zh-Hans', 'ノート', { content: 'ノート' }), 'Pacifico');
});

test('a layer with nothing of its own in a language comes back as it is', () => {
  const base = text('Habit Garden');
  assert.equal(resolveElementForLocale(base, undefined, { code: 'ja' }), base);
  // The same name filled in for a language draws the same layer too.
  assert.equal(resolveElementForLocale(base, { content: 'Habit Garden', origin: 'manual' }, { code: 'ja' }), base);
});

test('a face picked for one language is kept, the one the language would pick by itself included', () => {
  // The reported case: Japanese has the words of the base copy, so it is drawn
  // in Pacifico. Pulled apart for Japanese and set to Noto Sans JP, it went
  // back to Pacifico, because that is the face Japanese gets by itself.
  const picked = getRecommendedFontForLanguage('ja')!;
  const board: ArtboardState = {
    id: 'b',
    name: 'b',
    position: { x: 0, y: 0 },
    size: { width: 1206, height: 2622 },
    zoom: 1,
    backgroundColor: '#000000',
    elements: [text('Daily Notes')],
    localization: { baseLocale: 'en-US', locales: [{ code: 'ja' }] },
    localized: { ja: { t: { content: 'Daily Notes', origin: 'manual' } } },
  };
  const japanese = (from: ArtboardState) => projectArtboards([from], 'ja')[0].elements[0] as TextElementProps;
  assert.equal(japanese(board).fontFamily, 'Pacifico');
  board.localized!.ja.t = detachProperty(board.localized!.ja.t, japanese(board), 'fontFamily');
  const view = projectArtboards([board], 'ja')[0];
  const edited = { ...view, elements: [{ ...japanese(board), fontFamily: picked }] };
  for (const autoDetach of [false, true]) {
    const [saved] = unprojectArtboards([board], 'ja', [edited], { autoDetach });
    assert.equal(japanese(saved).fontFamily, picked, `autoDetach ${autoDetach}`);
    assert.equal((saved.elements[0] as TextElementProps).fontFamily, 'Pacifico', 'the other languages keep theirs');
  }
});
