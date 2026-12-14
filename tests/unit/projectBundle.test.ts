// bundleFromJson reads the project file a person picked to import. A file whose
// projectData holds no artboards is refused, with the message the import shows,
// before anything is stored: the editor opens no project without an artboard.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bundleFromJson, filesNotInBundle, notAProjectFile, readProjectFile } from '@/lib/account/projectBundle';
import type { ProjectBundle } from '@/lib/account/types';

const BOARD = {
  id: 'ab_1',
  name: 'Only board',
  position: { x: 0, y: 0 },
  size: { width: 1024, height: 500 },
  backgroundColor: '#ffffff',
  zoom: 1,
  elements: [],
};

test('a project file with no artboards is refused, with the message the import shows', () => {
  assert.throws(() => bundleFromJson({ id: 'proj_empty', name: 'Empty', projectData: [] }), {
    message: 'This file has no artboards, so there is nothing to import.',
  });
});

test('a project file with one artboard reads as before', () => {
  const bundle = bundleFromJson({ id: 'proj_one', name: 'One board', projectData: [BOARD] });
  assert.equal(bundle.manifest.name, 'One board');
  assert.equal(bundle.manifest.projectData.length, 1);
  assert.deepEqual(bundle.media, []);
});

test('a file with no artboard data at all keeps its own message', () => {
  assert.throws(() => bundleFromJson({ hello: 'world' }), {
    message: 'This file is missing its artboard data.',
  });
});

// readProjectFile is what a dropped .json goes through. Some other JSON (a
// simulator's metadata.json) is told apart from a project file that cannot
// be opened, so a drop can go on without the first and report the second.
test('a .json that is not a project file is told apart from a project that cannot open', () => {
  assert.deepEqual(readProjectFile('{"images": [{"filename": "01.png"}]}'), {
    notProject: true,
    reason: 'This file is missing its artboard data.',
  });
  assert.deepEqual(readProjectFile('not json at all'), {
    notProject: true,
    reason: 'It is not a project file exported from Open Screenshot Generator.',
  });
  assert.deepEqual(readProjectFile('42'), {
    notProject: true,
    reason: 'This file is not an Open Screenshot Generator project.',
  });
  assert.deepEqual(readProjectFile(JSON.stringify({ id: 'proj_empty', projectData: [] })), {
    notProject: false,
    reason: 'This file has no artboards, so there is nothing to import.',
  });
  const read = readProjectFile(JSON.stringify({ id: 'proj_one', name: 'One board', projectData: [BOARD] }));
  assert.ok('bundle' in read);
  assert.equal(read.bundle.manifest.name, 'One board');
});

// The open reads every artboard's size and list of layers. Without them it
// stopped after the import had stored the project, which then sat in Recent
// projects and would not open from there either.
test('a project file with an artboard the open cannot read is turned down before anything is stored', () => {
  const damaged = (board: Record<string, unknown>) =>
    readProjectFile(JSON.stringify({ id: 'proj_damaged', name: 'Damaged', projectData: [BOARD, board] }));
  const { elements: _elements, ...noLayers } = BOARD;
  assert.deepEqual(damaged({ ...noLayers, name: 'Home' }), {
    notProject: false,
    reason: 'The artboard "Home" in this file is damaged. Export the project again, then import the new file.',
  });
  const { name: _name, ...nameless } = BOARD;
  assert.deepEqual(damaged({ ...nameless, size: null }), {
    notProject: false,
    reason: 'An artboard in this file is damaged. Export the project again, then import the new file.',
  });
  assert.deepEqual(damaged({ ...BOARD, elements: [null] }), {
    notProject: false,
    reason: 'The artboard "Only board" in this file is damaged. Export the project again, then import the new file.',
  });
  // A board the open can read is still a project.
  assert.ok('bundle' in damaged({ ...BOARD, id: 'ab_2', elements: [{ id: 'el_1', type: 'text' }] }));
});

test('only a file shaped like a project is one', () => {
  assert.equal(notAProjectFile({ projectData: [] }), null);
  assert.equal(notAProjectFile([BOARD]), 'This file is missing its artboard data.');
  assert.equal(notAProjectFile(null), 'This file is not an Open Screenshot Generator project.');
});

// The Download button says how many files a downloaded project goes without:
// pictures, recordings and sounds its artboards point at, and imported fonts
// it lists, that the copy it came from had no file for.
test('a bundle counts the files its project uses and it has no copy of', () => {
  const picture = { id: 'el_pic', type: 'image', imageSrc: 'asset:media_pic' };
  const video = { id: 'el_vid', type: 'device', mediaId: 'media_vid' };
  const bundle = (media: string[], fonts: string[]): ProjectBundle => ({
    manifest: {
      formatVersion: 1,
      id: 'proj_files',
      name: 'Files',
      timestamp: '2026-12-12T10:00:00.000Z',
      projectData: [{ ...BOARD, elements: [picture, video] }] as unknown as ProjectBundle['manifest']['projectData'],
      media: [],
      fonts: [
        { id: 'font_a', family: 'Alpha', fileName: 'alpha.ttf', mimeType: 'font/ttf', format: 'truetype' },
        { id: 'font_b', family: 'Beta', fileName: 'beta.ttf', mimeType: 'font/ttf', format: 'truetype' },
      ] as unknown as ProjectBundle['manifest']['fonts'],
    },
    media: media.map((id) => ({ meta: { id } as ProjectBundle['media'][number]['meta'], blob: new Blob(['x']) })),
    fonts: fonts.map((id) => ({ meta: { id } as ProjectBundle['fonts'][number]['meta'], blob: new Blob(['x']) })),
    missingMedia: [],
  });
  assert.equal(filesNotInBundle(bundle(['media_pic', 'media_vid'], ['font_a', 'font_b'])), 0);
  assert.equal(filesNotInBundle(bundle(['media_pic'], ['font_a', 'font_b'])), 1);
  assert.equal(filesNotInBundle(bundle([], ['font_b'])), 3);
  // A file the bundle has that no artboard uses is not counted against it.
  assert.equal(filesNotInBundle(bundle(['media_pic', 'media_vid', 'media_spare'], ['font_a', 'font_b'])), 0);
});
