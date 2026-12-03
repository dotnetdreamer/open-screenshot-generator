// A translation run's strings, and the translations table's, go into the
// project as it is when they are saved, not into the copy the work began with.
// Each lands only where its layer, its language, the base text it translates
// and the language's text it replaces still read as they did; everything else
// that happened in the meantime stays.

import assert from 'node:assert/strict';
import test from 'node:test';
import type { ArtboardState, TextElementProps } from '@/types/artboard';
import { hash32 } from '@/lib/i18n/hash';
import { applyLocaleTextWrites, landLocaleTextWrites, type LocaleTextWrite } from '@/lib/i18n/translationCsv';

const LOCALIZATION = { baseLocale: 'en-US', locales: [{ code: 'fr-FR' }, { code: 'de-DE' }] };

function text(id: string, content: string): TextElementProps {
  return {
    id,
    type: 'text',
    content,
    position: { x: 0, y: 0 },
    size: { width: 400, height: 120 },
    rotation: 0,
    scale: 1,
    fontSize: 30,
    color: '#000000',
    fontFamily: 'Inter',
  } as unknown as TextElementProps;
}

/** One artboard with a headline and a caption, French and German, nothing translated yet. */
function project(): ArtboardState[] {
  return [
    {
      id: 'b1',
      name: 'One',
      position: { x: 0, y: 0 },
      size: { width: 1206, height: 2622 },
      backgroundColor: '#ffffff',
      elements: [text('headline', 'Track every habit'), text('caption', 'Get started')],
      localization: LOCALIZATION,
    } as ArtboardState,
  ];
}

/** A machine draft, written over what `boards` held when the run began. */
function draft(boards: ArtboardState[], elementId: string, locale: string, value: string): LocaleTextWrite {
  const board = boards[0];
  const el = board.elements.find((candidate) => candidate.id === elementId) as TextElementProps;
  return {
    artboardId: board.id,
    elementId,
    locale,
    value,
    origin: 'auto',
    wroteOver: { source: el.content, destination: board.localized?.[locale]?.[elementId]?.content ?? '' },
  };
}

const withElements = (boards: ArtboardState[], elements: ArtboardState['elements']): ArtboardState[] => [
  { ...boards[0], elements },
];
const french = (boards: ArtboardState[], id: string) => boards[0].localized?.['fr-FR']?.[id];

test('a draft lands where nothing changed, marked auto and hashed against the base text', () => {
  const begin = project();
  const landing = landLocaleTextWrites(begin, [draft(begin, 'headline', 'fr-FR', 'Suivez chaque habitude')]);
  assert.equal(landing.landed.length, 1);
  assert.equal(landing.changed.length, 0);
  assert.deepEqual(french(landing.artboards, 'headline'), {
    content: 'Suivez chaque habitude',
    origin: 'auto',
    sourceHash: hash32('Track every habit'),
  });
});

test('a layer deleted during the run stays deleted, and its draft is left out', () => {
  const begin = project();
  const drafts = [draft(begin, 'headline', 'fr-FR', 'Suivez chaque habitude'), draft(begin, 'caption', 'fr-FR', 'Commencer')];
  const latest = withElements(begin, [begin[0].elements[0]]);
  const landing = landLocaleTextWrites(latest, drafts);
  assert.deepEqual(landing.artboards[0].elements.map((el) => el.id), ['headline']);
  assert.equal(french(landing.artboards, 'caption'), undefined);
  assert.deepEqual(landing.changed.map((write) => write.elementId), ['caption']);
});

test('a layer pasted and an edit undone during the run stay as they are now', () => {
  const begin = project();
  const drafts = [draft(begin, 'caption', 'fr-FR', 'Commencer')];
  // Pasted: a new layer. Undone: the headline's colour, back to what it was before.
  const latest = withElements(begin, [
    { ...begin[0].elements[0], color: '#ff0000' } as TextElementProps,
    begin[0].elements[1],
    text('pasted', 'Get started'),
  ]);
  const landing = landLocaleTextWrites(latest, drafts);
  assert.deepEqual(landing.artboards[0].elements, latest[0].elements);
  assert.equal(french(landing.artboards, 'caption')?.content, 'Commencer');
  assert.equal(french(landing.artboards, 'pasted'), undefined);
});

test('a base text edited during the run keeps the edit, and the draft of the old text is left out', () => {
  const begin = project();
  const latest = withElements(begin, [{ ...begin[0].elements[0], content: 'Track every single habit' } as TextElementProps, begin[0].elements[1]]);
  const landing = landLocaleTextWrites(latest, [draft(begin, 'headline', 'fr-FR', 'Suivez chaque habitude')]);
  assert.equal(landing.artboards, latest);
  assert.equal(landing.changed.length, 1);
});

test("a translation typed in during the run is kept, and the draft that would replace it is left out", () => {
  const begin = project();
  const latest = [{ ...begin[0], localized: { 'fr-FR': { headline: { content: 'Chaque habitude compte', origin: 'manual' as const } } } }];
  const landing = landLocaleTextWrites(latest, [draft(begin, 'headline', 'fr-FR', 'Suivez chaque habitude')]);
  assert.equal(french(landing.artboards, 'headline')?.content, 'Chaque habitude compte');
  assert.equal(landing.changed.length, 1);
});

test('a language removed during the run gets nothing written under it', () => {
  const begin = project();
  const latest = [{ ...begin[0], localization: { baseLocale: 'en-US', locales: [{ code: 'de-DE' }] } }];
  const landing = landLocaleTextWrites(latest, [draft(begin, 'headline', 'fr-FR', 'Suivez chaque habitude'), draft(begin, 'headline', 'de-DE', 'Verfolge jede Gewohnheit')]);
  assert.equal(landing.artboards[0].localized?.['fr-FR'], undefined);
  assert.equal(landing.artboards[0].localized?.['de-DE']?.headline?.content, 'Verfolge jede Gewohnheit');
  assert.deepEqual(landing.changed.map((write) => write.locale), ['fr-FR']);
});

test('an artboard deleted during the run takes its drafts with it', () => {
  const begin = project();
  const landing = landLocaleTextWrites([{ ...begin[0], id: 'b2' }], [draft(begin, 'headline', 'fr-FR', 'Suivez chaque habitude')]);
  assert.equal(landing.landed.length, 0);
  assert.equal(landing.changed.length, 1);
});

test('what else the language holds for the layer, set during the run, stays under the draft', () => {
  const begin = project();
  const latest = [{ ...begin[0], localized: { 'fr-FR': { headline: { fontFamily: 'Poppins' } } } }];
  const landing = landLocaleTextWrites(latest, [draft(begin, 'headline', 'fr-FR', 'Suivez chaque habitude')]);
  assert.equal(french(landing.artboards, 'headline')?.fontFamily, 'Poppins');
  assert.equal(french(landing.artboards, 'headline')?.content, 'Suivez chaque habitude');
});

test('a stale machine string worded the same way again is no longer stale', () => {
  const begin = [{ ...project()[0], localized: { 'fr-FR': { headline: { content: 'Suivez chaque habitude', origin: 'auto' as const, sourceHash: hash32('Track habits') } } } }];
  const landing = landLocaleTextWrites(begin, [draft(begin, 'headline', 'fr-FR', 'Suivez chaque habitude')]);
  assert.equal(french(landing.artboards, 'headline')?.sourceHash, hash32('Track every habit'));
});

test('a typed string lands only over what it was typed over, and nothing changed comes back by reference', () => {
  const begin = project();
  const typed: LocaleTextWrite = {
    artboardId: 'b1',
    elementId: 'caption',
    locale: 'fr-FR',
    value: 'On y va',
    wroteOver: { source: 'Get started', destination: '' },
  };
  const landing = landLocaleTextWrites(begin, [typed]);
  assert.deepEqual(french(landing.artboards, 'caption'), { content: 'On y va', origin: 'manual', sourceHash: hash32('Get started') });
  const again = landLocaleTextWrites(landing.artboards, [{ ...typed, wroteOver: { source: 'Get started', destination: 'On y va' } }]);
  assert.equal(again.artboards, landing.artboards);
  assert.equal(landLocaleTextWrites(begin, []).artboards, begin);
});

test('writing without a check, as a CSV import into the open project does, is unchanged', () => {
  const begin = project();
  const next = applyLocaleTextWrites(begin, [{ artboardId: 'b1', elementId: 'caption', locale: 'fr-FR', value: 'Commencer' }]);
  assert.deepEqual(french(next, 'caption'), { content: 'Commencer', origin: 'manual', sourceHash: hash32('Get started') });
  assert.equal(applyLocaleTextWrites(next, [{ artboardId: 'b1', elementId: 'caption', locale: 'fr-FR', value: 'Commencer' }]), next);
});
