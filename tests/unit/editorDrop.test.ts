import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  dropHasProjectFile,
  dropToast,
  droppedFileKind,
  keepEditorDrop,
  matchesAccept,
  projectDropNote,
  projectNotOpenedToast,
  videoLayerSize,
  type DropReport,
} from '@/lib/intake/editorDrop';

const file = (name: string, type = '') => new File(['x'], name, { type });

const nothing: DropReport = {
  framed: 0,
  images: 0,
  videos: 0,
  sounds: 0,
  artboardName: 'Artboard 2',
  fonts: [],
  unreadable: [],
  unsupported: [],
};

test('accept lists match by extension, exact type and type family', () => {
  assert.equal(matchesAccept(file('Clip.MOV'), '.mp4,.mov'), true);
  assert.equal(matchesAccept(file('clip', 'video/webm'), 'video/mp4,video/webm'), true);
  assert.equal(matchesAccept(file('voice', 'audio/x-m4a'), 'audio/*'), true);
  assert.equal(matchesAccept(file('notes.txt', 'text/plain'), 'audio/*,.mp3'), false);
  // A file with no type never matches a family.
  assert.equal(matchesAccept(file('mystery'), 'audio/*'), false);
});

test('each dropped file is read as the kind its own picker takes', () => {
  assert.equal(droppedFileKind(file('My app.json', 'application/json')), 'project');
  assert.equal(droppedFileKind(file('Brand.woff2')), 'font');
  assert.equal(droppedFileKind(file('Brand.TTF', 'font/ttf')), 'font');
  assert.equal(droppedFileKind(file('shot.png', 'image/png')), 'image');
  assert.equal(droppedFileKind(file('shot.jpg')), 'image');
  assert.equal(droppedFileKind(file('logo.svg', 'image/svg+xml')), 'vector');
  assert.equal(droppedFileKind(file('demo.mov', 'video/quicktime')), 'video');
  // A .webm is read as a video whatever its type. The drop checks it for a
  // picture, and one with none goes in as a sound.
  assert.equal(droppedFileKind(file('demo.webm', 'audio/webm')), 'video');
  assert.equal(droppedFileKind(file('voice.webm', 'video/webm')), 'video');
  assert.equal(droppedFileKind(file('tap.mp3', 'audio/mpeg')), 'sound');
  assert.equal(droppedFileKind(file('voice.m4a', 'audio/x-m4a')), 'sound');
  assert.equal(droppedFileKind(file('notes.pdf', 'application/pdf')), null);
});

test('a dropped folder gives its pictures, videos, sounds and fonts, not its .json', () => {
  assert.equal(keepEditorDrop(file('Contents.json', 'application/json'), true), false);
  assert.equal(keepEditorDrop(file('notes.pdf', 'application/pdf'), true), false);
  assert.equal(keepEditorDrop(file('01.png', 'image/png'), true), true);
  assert.equal(keepEditorDrop(file('demo.mp4', 'video/mp4'), true), true);
  // Loose, every file is kept, so the toast can name the ones left out.
  assert.equal(keepEditorDrop(file('My app.json', 'application/json'), false), true);
  assert.equal(keepEditorDrop(file('notes.pdf', 'application/pdf'), false), true);
});

test('a dropped video keeps its shape inside 60% of the artboard', () => {
  assert.deepEqual(videoLayerSize({ width: 1080, height: 1920 }, { width: 1290, height: 2796 }), { width: 774, height: 1376 });
  assert.deepEqual(videoLayerSize({ width: 1920, height: 1080 }, { width: 1290, height: 2796 }), { width: 774, height: 435 });
  assert.deepEqual(videoLayerSize({ width: 0, height: 0 }, { width: 1290, height: 2796 }), { width: 500, height: 900 });
});

test('the toast says what was placed and where', () => {
  assert.deepEqual(dropToast({ ...nothing, framed: 3 }), {
    title: 'Screenshots placed',
    description: '3 in device frames.',
  });
  assert.deepEqual(dropToast({ ...nothing, framed: 2, images: 1 }), {
    title: 'Screenshots placed',
    description: '2 in device frames, 1 image added to Artboard 2.',
  });
  assert.deepEqual(dropToast({ ...nothing, videos: 1 }), {
    title: '1 video added',
    description: 'On Artboard 2.',
  });
  assert.deepEqual(dropToast({ ...nothing, images: 2, videos: 1, sounds: 1, fonts: ['Brand'] }), {
    title: '2 images, 1 video and 1 sound added',
    description: 'On Artboard 2. Brand is in the font list.',
  });
});

test('fonts alone are announced the way the font picker announces one', () => {
  assert.deepEqual(dropToast({ ...nothing, fonts: ['Brand'] }), {
    title: 'Brand is ready',
    description: 'It is now in the font list for every project on this device.',
  });
  assert.deepEqual(dropToast({ ...nothing, fonts: ['Brand', 'Brand Bold'] }), {
    title: '2 fonts are ready',
    description: 'They are now in the font list for every project on this device.',
  });
});

test('files left out are named, and a drop that added nothing says so', () => {
  assert.deepEqual(dropToast({ ...nothing, unsupported: ['notes.pdf'] }), {
    title: 'Nothing was added',
    description: 'notes.pdf is not a picture, video, sound, font or project file.',
    variant: 'destructive',
  });
  assert.deepEqual(
    dropToast({ ...nothing, unreadable: [{ name: 'clip.mov', reason: 'Could not read this video file. Use an MP4, MOV or WebM recording.' }] }),
    {
      title: 'clip.mov could not be read',
      description: 'Could not read this video file. Use an MP4, MOV or WebM recording.',
      variant: 'destructive',
    }
  );
  assert.deepEqual(dropToast({ ...nothing, images: 1, unreadable: [{ name: 'a.mov' }], unsupported: ['b.pdf', 'c.zip', 'd.doc', 'e.txt'] }), {
    title: '1 image added',
    description:
      'On Artboard 2. a.mov could not be read. b.pdf, c.zip and 2 more are not pictures, videos, sounds, fonts or project files.',
  });
});

test('a drop has a project file only when one was dropped loose', () => {
  assert.equal(dropHasProjectFile({ files: [file('shot.png', 'image/png'), file('Peakready.json', 'application/json')] }), true);
  // A dropped folder shows up as one entry named for the folder.
  assert.equal(dropHasProjectFile({ files: [file('Screenshots')] }), false);
  assert.equal(dropHasProjectFile({ files: [] }), false);
  assert.equal(dropHasProjectFile({ files: null }), false);
});

test('an opened project names the rest of its drop, and says how to add only what can be added', () => {
  const none = { addable: [], projects: [], unreadable: [], unsupported: [] };
  assert.equal(projectDropNote(none), '');
  // A PDF can never be added, so the note does not say to drop it again.
  assert.equal(
    projectDropNote({ ...none, unsupported: ['brief.pdf'] }),
    'brief.pdf is not a picture, video, sound, font or project file.'
  );
  assert.equal(projectDropNote({ ...none, addable: ['shot.png'] }), 'shot.png was not added. Drop it again to add it.');
  assert.equal(
    projectDropNote({
      addable: ['01.png', '02.png', '03.png', 'Brand.ttf'],
      projects: ['Other.json'],
      unreadable: ['Broken.json'],
      unsupported: ['metadata.json', 'brief.pdf'],
    }),
    '01.png, 02.png and 2 more were not added. Drop them again to add them. ' +
      'Other.json was not opened. Drop it on its own to open it. ' +
      'Broken.json could not be read. ' +
      'metadata.json and brief.pdf are not pictures, videos, sounds, fonts or project files.'
  );
  assert.equal(
    projectDropNote({ ...none, projects: ['A.json', 'B.json'] }),
    'A.json and B.json were not opened. Drop each one on its own to open it.'
  );
});

test('a project file that did not open is named, with the reason when it is the only one', () => {
  assert.deepEqual(
    projectNotOpenedToast([{ name: 'metadata.json', notProject: true, reason: 'This file is missing its artboard data.' }]),
    {
      title: 'metadata.json could not be imported',
      description: 'This file is missing its artboard data.',
      variant: 'destructive',
    }
  );
  assert.deepEqual(
    projectNotOpenedToast([
      { name: 'a.json', notProject: true, reason: 'This file is missing its artboard data.' },
      { name: 'b.json', notProject: false, reason: 'This file has no artboards, so there is nothing to import.' },
    ]),
    {
      title: 'Those files could not be imported',
      description: 'a.json and b.json could not be opened as projects.',
      variant: 'destructive',
    }
  );
});
