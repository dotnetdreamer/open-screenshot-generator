import { test } from 'node:test';
import assert from 'node:assert/strict';
import { exportNotice, fontsDidNotLoad, uploadFontWarning, type ExportRun } from '@/lib/exportNotice';

const video = (over: Partial<ExportRun>): ExportRun => ({
  kind: 'video',
  saved: [{ filename: '01_Fonts_AppPreview.mp4' }, { filename: '02_Shapes_AppPreview.mp4' }],
  total: 2,
  families: [],
  ended: 'done',
  ...over,
});

const images = (over: Partial<ExportRun>): ExportRun => ({
  kind: 'image',
  saved: [{ filename: '01_Home.png' }, { filename: '02_Search.png' }],
  total: 4,
  families: [],
  ended: 'done',
  ...over,
});

test('every font that did not load is named, however many there are', () => {
  assert.equal(fontsDidNotLoad([]), null);
  assert.equal(fontsDidNotLoad(['Outfit']), 'Outfit did not load');
  assert.equal(fontsDidNotLoad(['Inter', 'Outfit']), 'Inter and Outfit did not load');
  // It said "3 fonts did not load", which left the person to find them.
  assert.equal(fontsDidNotLoad(['Inter', 'Lilita One', 'Outfit']), 'Inter, Lilita One and Outfit did not load');
});

test("a video batch keeps an earlier file's font warning, and names that file", () => {
  // The first file went without Outfit and the second had every font: the
  // second file's "Video exported" used to replace the warning.
  const notice = exportNotice(video({ families: ['Outfit'], fontless: ['01_Fonts_AppPreview.mp4'] }))!;
  assert.equal(notice.title, 'Outfit did not load');
  assert.equal(
    notice.description,
    '2 of 2 videos downloaded. "01_Fonts_AppPreview.mp4" has its text in a different font. Check your connection, then export again.'
  );
  assert.equal(notice.destructive, true);
});

test('a warning that covers every file says so once, and any other number of files is named', () => {
  const all = exportNotice(
    video({ families: ['Outfit'], fontless: ['01_Fonts_AppPreview.mp4', '02_Shapes_AppPreview.mp4'], folder: 'C:/out' })
  )!;
  assert.equal(all.description, '2 of 2 videos saved to C:/out, with the text in a different font. Check your connection, then export again.');

  // Three or more used to be a count ("3 of these videos"), which left the
  // person to open every file to find them.
  const files = ['01_A.mp4', '02_B.mp4', '03_C.mp4', '04_D.mp4', '05_E.mp4'];
  const three = exportNotice(
    video({ saved: files.map((filename) => ({ filename })), total: 5, families: ['Inter'], fontless: files.slice(0, 3) })
  )!;
  assert.equal(
    three.description,
    '5 of 5 videos downloaded. "01_A.mp4", "02_B.mp4" and "03_C.mp4" have their text in a different font. Check your connection, then export again.'
  );
  const four = exportNotice(
    images({ saved: files.map((filename) => ({ filename })), total: 5, families: ['Inter'], fontless: files.slice(1) })
  )!;
  assert.equal(
    four.description,
    '5 of 5 images downloaded. "02_B.mp4", "03_C.mp4", "04_D.mp4" and "05_E.mp4" have their text in a different font. Check your connection, then export again.'
  );
});

test('one video says where it went, in the words it always used', () => {
  assert.deepEqual(exportNotice(video({ saved: [{ filename: '01_Fonts_AppPreview.mp4' }], total: 1 })), {
    title: 'Video exported',
    description: '"01_Fonts_AppPreview.mp4" has been downloaded.',
    destructive: false,
    offerShare: false,
  });
  const fonts = exportNotice(
    video({ saved: [{ filename: '01_Fonts_AppPreview.mp4', path: '/tmp/01_Fonts_AppPreview.mp4' }], total: 1, families: ['Outfit'] })
  )!;
  assert.equal(fonts.title, 'Outfit did not load');
  assert.equal(fonts.description, 'Saved to /tmp/01_Fonts_AppPreview.mp4, with the text in a different font. Check your connection, then export again.');
});

test('a stopped image export says it was stopped, and which fonts its files went without', () => {
  // A cancelled run said "Export stopped" and nothing about the fonts in the
  // files it had already written. Then it named the fonts and not the stop.
  const notice = exportNotice(images({ ended: 'cancelled', families: ['Outfit'] }))!;
  assert.equal(notice.title, 'Export stopped');
  assert.equal(
    notice.description,
    '2 of 4 images downloaded, with the text in a different font. Outfit did not load. Check your connection, then export again.'
  );
  // Stopping is a choice, so the CLI has nothing to refuse.
  assert.equal(notice.shortfall, undefined);

  assert.deepEqual(exportNotice(images({ ended: 'cancelled' })), {
    title: 'Export stopped',
    description: '2 of 4 images downloaded',
    destructive: true,
    offerShare: false,
  });
  assert.deepEqual(exportNotice(images({ ended: 'cancelled', saved: [] })), {
    title: 'Export cancelled',
    destructive: false,
    offerShare: false,
  });
});

test('an export that failed part way says so, and does not offer to share what it wrote', () => {
  // The summary in the finally block replaced the failure with "Export
  // complete" and a Share button.
  assert.deepEqual(exportNotice(images({ ended: 'failed' })), {
    title: 'Export failed',
    description: '2 of 4 images downloaded. Try the export again.',
    destructive: true,
    offerShare: false,
    shortfall: '2 of 4 images downloaded. Try the export again.',
  });
  assert.deepEqual(exportNotice(images({ ended: 'failed', saved: [] })), {
    title: 'Export failed',
    description: 'Try the export again.',
    destructive: true,
    offerShare: false,
    shortfall: 'Try the export again.',
  });
});

const five = ['01_Home.png', '03_Map.png', '04_Club.png', '05_Streak.png', '06_Badges.png'].map((filename) => ({ filename }));

test('an artboard the run went past is named in the title, with no Share button', () => {
  // The export went on past "Duel", whose picture never loaded, and its
  // summary said "Export complete" with a Share button over the toast that
  // said so.
  assert.deepEqual(exportNotice(images({ saved: five, total: 6, missed: [{ name: 'Duel', pictures: true }] })), {
    title: '"Duel" wasn\'t exported',
    description: '5 of 6 images downloaded. Some pictures in "Duel" did not load. Check your connection, then export again.',
    destructive: true,
    offerShare: false,
    shortfall:
      '"Duel" wasn\'t exported. 5 of 6 images downloaded. Some pictures in "Duel" did not load. Check your connection, then export again.',
  });

  // Another error has no picture to blame.
  const other = exportNotice(
    images({ saved: five.slice(0, 4), total: 6, missed: [{ name: 'Duel', pictures: true }, { name: 'Profile', pictures: false }] })
  )!;
  assert.equal(other.title, '"Duel" and "Profile" weren\'t exported');
  assert.equal(other.description, '4 of 6 images downloaded. Some pictures in "Duel" did not load. Check your connection, then export again.');
  const error = exportNotice(images({ saved: five, total: 6, missed: [{ name: 'Profile', pictures: false }] }))!;
  assert.equal(error.description, '5 of 6 images downloaded. Try the export again.');

  // A lone artboard that was not exported has nothing downloaded to report.
  const alone = exportNotice(images({ saved: [], total: 1, missed: [{ name: 'Duel', pictures: true }] }))!;
  assert.equal(alone.title, '"Duel" wasn\'t exported');
  assert.equal(alone.description, 'Some pictures in "Duel" did not load. Check your connection, then export again.');
});

test('three or more artboards gone past are counted in the title and named after it, language and size included', () => {
  const notice = exportNotice(
    images({
      saved: five.slice(0, 3),
      total: 6,
      missed: [
        { name: 'Duel', language: 'German', pictures: true },
        { name: 'Duel', language: 'German', size: 'iPad 13-inch', pictures: true },
        { name: 'Profile', pictures: false },
      ],
    })
  )!;
  assert.equal(notice.title, "3 images weren't exported");
  assert.equal(
    notice.description,
    '3 of 6 images downloaded. "Duel" in German, "Duel" in German at iPad 13-inch and "Profile" weren\'t exported. ' +
      'Some pictures in "Duel" in German and "Duel" in German at iPad 13-inch did not load. Check your connection, then export again.'
  );
});

test('an artboard gone past and a font that did not load are both said, as is a stop', () => {
  const fonts = exportNotice(
    images({ saved: five, total: 6, families: ['Outfit'], missed: [{ name: 'Duel', pictures: true }] })
  )!;
  assert.equal(fonts.title, '"Duel" wasn\'t exported');
  assert.equal(
    fonts.description,
    '5 of 6 images downloaded, with the text in a different font. Some pictures in "Duel" did not load. Outfit did not load. Check your connection, then export again.'
  );

  const stopped = exportNotice(
    images({ ended: 'cancelled', saved: five.slice(0, 1), total: 6, missed: [{ name: 'Duel', pictures: true }] })
  )!;
  assert.equal(stopped.title, 'Export stopped');
  assert.equal(
    stopped.description,
    '1 of 6 images downloaded. "Duel" wasn\'t exported. Some pictures in "Duel" did not load. Check your connection, then export again.'
  );
});

test('a store upload names the picture, the language and every font it went without', () => {
  assert.equal(
    uploadFontWarning('Home', 'de-DE', ['Inter', 'Outfit']),
    '"Home" in de-DE has its text in a different font, because Inter and Outfit did not load. Check your connection, then upload again.'
  );
  assert.equal(
    uploadFontWarning('Home', null, ['Outfit']),
    '"Home" has its text in a different font, because Outfit did not load. Check your connection, then upload again.'
  );
});

test("a failed video keeps the error's own words, and the fonts move into the description", () => {
  const notice = exportNotice(
    video({
      ended: 'failed',
      saved: [{ filename: '01_Fonts_AppPreview.mp4' }],
      total: 3,
      families: ['Outfit'],
      fontless: ['01_Fonts_AppPreview.mp4'],
      failure: 'This browser cannot encode H.264 MP4. Use the desktop app, Chrome or Edge.',
    })
  )!;
  assert.equal(notice.title, 'Video export failed');
  assert.equal(
    notice.description,
    'This browser cannot encode H.264 MP4. Use the desktop app, Chrome or Edge. 1 of 3 videos downloaded, with the text in a different font. Outfit did not load. Check your connection, then export again.'
  );
});

test('a clean run of several images offers to share them, and nothing is said when nothing was written', () => {
  assert.deepEqual(exportNotice(images({ total: 2 })), {
    title: 'Export complete',
    description: '2 of 2 images downloaded',
    destructive: false,
    offerShare: true,
  });
  assert.equal(exportNotice(images({ saved: [{ filename: '01_Home.png' }], total: 1 }))!.offerShare, false);
  assert.equal(exportNotice(video({ saved: [], total: 2 })), null);
  // A font a file that was never written went without is nobody's concern.
  assert.equal(exportNotice(video({ saved: [], total: 2, families: ['Outfit'] })), null);
});

test('an artboard with a picture this device no longer has, or cannot read, says to add it again', () => {
  // A stored picture that's gone won't come back with a connection
  // (LostPicturesError), so the notice doesn't send people checking theirs.
  const gone = exportNotice(images({ saved: five, total: 6, missed: [{ name: 'Duel', pictures: false, lost: 'gone' }] }))!;
  assert.equal(gone.title, '"Duel" wasn\'t exported');
  assert.equal(gone.description, '5 of 6 images downloaded. Some pictures in "Duel" are no longer on this device. Add the pictures again, then export.');
  assert.equal(gone.destructive, true);
  assert.equal(gone.offerShare, false);

  const unreadable = exportNotice(images({ saved: [], total: 1, missed: [{ name: 'Duel', pictures: false, lost: 'unreadable' }] }))!;
  assert.equal(unreadable.description, 'Some pictures in "Duel" can\'t be read. Add the pictures again, then export.');

  // With a template picture that didn't load as well, both ways out are said.
  const both = exportNotice(
    images({
      saved: five.slice(0, 4),
      total: 6,
      missed: [
        { name: 'Duel', pictures: true },
        { name: 'Profile', pictures: false, lost: 'gone' },
      ],
    })
  )!;
  assert.equal(
    both.description,
    '4 of 6 images downloaded. Some pictures in "Duel" did not load. Some pictures in "Profile" are no longer on this device. ' +
      'Add the pictures again, check your connection, then export again.'
  );
});
