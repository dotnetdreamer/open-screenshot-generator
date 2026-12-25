import { test } from 'node:test';
import assert from 'node:assert/strict';
import { boardFileToken, dialogFileName, nameNotTaken, sanitizeFileName } from '@/lib/fileNames';
import type { ShapeElementProps } from '@/types/artboard';
import { boardOf, type NamedBoard } from '../../cli/src/commands/manifest';

/**
 * Export file names are spelled once, the way a browser download keeps them,
 * and that spelling is what the notice, the headless bridge and the CLI name.
 * The cases are names Chrome and Edge were seen changing through the CLI's own
 * download path (CDP Browser.setDownloadBehavior), each with the spelling the
 * export now gives it. Chrome saves every one of those spellings unchanged.
 */

const CASES: [asked: string, spelled: string][] = [
  ['01_reserved_a\\b/c:d*e?f"g<h>i|j.png', '01_reserved_a_b_c_d_e_f_g_h_i_j.png'],
  ['tilde~x.png', 'tilde_x.png'],
  ['zwj‍x.png', 'zwj_x.png'],
  ['soft­hyphen.png', 'soft_hyphen.png'],
  ['rlm‏x.png', 'rlm_x.png'],
  ['rlo‮x.png', 'rlo_x.png'],
  ['bom﻿x.png', 'bom_x.png'],
  ['bell\u0007x.png', 'bell_x.png'],
  ['nul\u0000x.png', 'nul_x.png'],
  ['tab\tx.png', 'tab_x.png'],
  ['nel\u0085x.png', 'nel_x.png'],
  ['nonchar﷐x.png', 'nonchar_x.png'],
  ['lone\uD800x.png', 'lone_x.png'],
  ['family\u{1F468}‍\u{1F469}‍\u{1F467}x.png', 'family\u{1F468}_\u{1F469}_\u{1F467}x.png'],
  ['.leadingdot.png', '_leadingdot.png'],
  [' leadingspace.png', '_leadingspace.png'],
  ['trailingspace.png ', 'trailingspace.png_'],
  ['trailingdot.png.', 'trailingdot.png_'],
  ['con.png', '_con.png'],
  ['NUL.txt.png', '_NUL.txt.png'],
  ['com1.png', '_com1.png'],
  ['desktop.ini', '_desktop.ini'],
];

/** What Chrome keeps as it is: nothing in any of these needs a new spelling. */
const KEPT = [
  'punct %20#&;\'[]{}()!@$^+=,x.png',
  'emoji\u{1F44D}x.png',
  'vs16❤️x.png',
  'combining éx.png',
  'nbsp x.png',
  'conx.png',
  'a..png',
  '01_Blank_Artboard_iPhone-6_3-Portrait_1206x2622.png',
];

test('a name is spelled the way the browser saves it', () => {
  for (const [asked, spelled] of CASES) {
    assert.equal(sanitizeFileName(asked), spelled, JSON.stringify(asked));
  }
});

test('a name the browser keeps is kept', () => {
  for (const name of KEPT) assert.equal(sanitizeFileName(name), name, JSON.stringify(name));
});

test('a spelled name is spelled again unchanged', () => {
  for (const [asked] of CASES) {
    const once = sanitizeFileName(asked);
    assert.equal(sanitizeFileName(once), once, JSON.stringify(asked));
  }
});

test("an artboard's name is spelled with underscores for spaces and for what a browser changes", () => {
  assert.equal(boardFileToken('Duel: 2 > 1? "Yes" / No'), 'Duel__2___1___Yes____No');
  assert.equal(boardFileToken('Before ~ after'), 'Before___after');
  assert.equal(boardFileToken('Family \u{1F468}‍\u{1F469}‍\u{1F467}'), 'Family_\u{1F468}_\u{1F469}_\u{1F467}');
  assert.equal(boardFileToken('Screen 1'), 'Screen_1');
});

test("a long artboard name is cut short by bytes, never through a character", () => {
  assert.equal(boardFileToken('a'.repeat(120)), 'a'.repeat(120));
  assert.equal(boardFileToken('a'.repeat(121)), 'a'.repeat(120));
  // 117 bytes, then a four-byte emoji that would go past 120. Cut by UTF-16
  // unit, its first half (three bytes as UTF-8) would still fit.
  assert.equal(boardFileToken(`${'a'.repeat(117)}\u{1F44D}`), 'a'.repeat(117));
  // Three bytes a character: 40 of them.
  assert.equal(boardFileToken('中'.repeat(50)), '中'.repeat(40));
  // A 300 character name, which Chrome would not save at all, fits once cut.
  const long = `01_${boardFileToken('Long '.repeat(60))}_iPhone-6_9-Portrait_1290x2796.png`;
  assert.ok(new TextEncoder().encode(long).length < 255, `${long.length}`);
});

test('osg manifest finds the artboard of a file named with punctuation', () => {
  const boards = [
    { id: 'ab_plain', name: 'Plain' },
    { id: 'ab_duel', name: 'Duel: 2 > 1?' },
    { id: 'ab_long', name: 'Long '.repeat(60) },
  ];
  assert.equal(boardOf('01_Plain_1290x2796.png', boards), 'ab_plain');
  assert.equal(boardOf('02_Duel__2___1__iPhone-6_9-Portrait_1290x2796.png', boards), 'ab_duel');
  assert.equal(boardOf(`03_${boardFileToken('Long '.repeat(60))}_1290x2796.png`, boards), 'ab_long');
  assert.equal(boardOf('04_Something_else.png', boards), null);
});

test('osg manifest tells apart two artboards whose names are spelled the same by their numbers', () => {
  // Both names spell "Setup__Done": only the number says which file is whose.
  const boards = [
    { id: 'ab_colon', name: 'Setup: Done' },
    { id: 'ab_question', name: 'Setup? Done' },
  ];
  assert.equal(boardOf('01_Setup__Done_iPhone-6_9-Portrait_1290x2796.png', boards), 'ab_colon');
  assert.equal(boardOf('02_Setup__Done_iPhone-6_9-Portrait_1290x2796.png', boards), 'ab_question');
  // A run with several languages puts the language first.
  assert.equal(boardOf('de-DE_02_Setup__Done_1290x2796.png', boards, ['en-US', 'de-DE']), 'ab_question');
});

test('osg manifest does not give a file to an artboard whose name only starts the one it carries', () => {
  const boards = [
    { id: 'ab_home', name: 'Home' },
    { id: 'ab_home_screen', name: 'Home screen' },
  ];
  assert.equal(boardOf('01_Home_iPhone-6_9-Portrait_1290x2796.png', boards), 'ab_home');
  assert.equal(boardOf('02_Home_screen_iPhone-6_9-Portrait_1290x2796.png', boards), 'ab_home_screen');
});

test('osg manifest numbers PNGs among the screenshot artboards and videos among all of them', () => {
  // osg render leaves header art out of the numbers; osg video counts every artboard.
  const boards: NamedBoard[] = [
    { id: 'ab_header', name: 'Summer sale', creativeAsset: 'header', size: { width: 4320, height: 1080 } },
    { id: 'ab_colon', name: 'Setup: Done' },
    { id: 'ab_question', name: 'Setup? Done' },
  ];
  assert.equal(boardOf('01_Setup__Done_1290x2796.png', boards), 'ab_colon');
  assert.equal(boardOf('02_Setup__Done_1290x2796.png', boards), 'ab_question');
  assert.equal(boardOf('02_Setup__Done_StoreReady.mp4', boards), 'ab_colon');
  assert.equal(boardOf('03_Setup__Done_StoreReady_Text.mp4', boards), 'ab_question');
});

test("osg manifest reads the editor's own screenshot export, which leaves App Preview artboards out of the numbers", () => {
  // "Intro" moves. The screenshot dialog exports no PNG of it and numbers the
  // next artboard 01; osg render exports it as a still and numbers that one 02.
  const moving: ShapeElementProps = {
    id: 'el_intro',
    type: 'shape',
    shapeType: 'rectangle',
    position: { x: 0, y: 0 },
    size: { width: 100, height: 100 },
    rotation: 0,
    scale: 1,
    fillColor: '#ff0000',
    strokeColor: '#000000',
    strokeWidth: 0,
    animation: { enter: 'fade', enterDuration: 1 },
  };
  const boards: NamedBoard[] = [
    { id: 'ab_intro', name: 'Intro', elements: [moving] },
    { id: 'ab_colon', name: 'Setup: Done' },
    { id: 'ab_question', name: 'Setup? Done' },
  ];
  // Only the dialog gives "Setup: Done" 01, and only osg render gives "Setup? Done" 03.
  assert.equal(boardOf('01_Setup__Done_1290x2796.png', boards), 'ab_colon');
  assert.equal(boardOf('03_Setup__Done_1290x2796.png', boards), 'ab_question');
  // 02 is "Setup? Done" from the dialog or "Setup: Done" from osg render.
  assert.equal(boardOf('02_Setup__Done_1290x2796.png', boards), null);
  // A video is numbered among every artboard, whichever way it was exported.
  assert.equal(boardOf('02_Setup__Done_AppPreview.mp4', boards), 'ab_colon');
});

test('osg manifest finds header art by the name the export gives it, not by a name it happens to contain', () => {
  const boards: NamedBoard[] = [
    { id: 'ab_appstore', name: 'AppStore' },
    { id: 'ab_header', name: 'Summer sale', creativeAsset: 'header', size: { width: 4320, height: 1080 } },
  ];
  assert.equal(boardOf('AppStore_Header_Summer_sale_4320x1080.png', boards), 'ab_header');
  assert.equal(boardOf('fr-FR_AppStore_Header_Summer_sale_4320x1080.png', boards, ['fr-FR']), 'ab_header');
});

test('osg manifest gives a file from before the artboards moved to the one whose name it carries, or to none', () => {
  // Rendered as 01_Home_screen while "Home screen" was first; "Intro" went in front since.
  const moved = [
    { id: 'ab_intro', name: 'Intro' },
    { id: 'ab_home_screen', name: 'Home screen' },
    { id: 'ab_home', name: 'Home' },
    { id: 'ab_home_iphone', name: 'Home iPhone' },
  ];
  assert.equal(boardOf('01_Home_screen_1290x2796.png', moved), 'ab_home_screen');
  // "Home_iPhone" starts the rest, but runs on into the size, so it is not the name carried.
  assert.equal(boardOf('01_Home_iPhone-6_9-Portrait_1290x2796.png', moved), 'ab_home');
  // Two artboards carry the name and the number fits neither: either could have made it.
  const twins = [
    { id: 'ab_intro', name: 'Intro' },
    { id: 'ab_colon', name: 'Setup: Done' },
    { id: 'ab_question', name: 'Setup? Done' },
  ];
  assert.equal(boardOf('01_Setup__Done_1290x2796.png', twins), null);
});

test('the desktop Save dialog keeps a dot at the start of a name, and spells the rest as a download', () => {
  // The store readiness answers have to be a dotfile: the guard reads that name.
  assert.equal(sanitizeFileName('.app-review-readiness.json'), '_app-review-readiness.json');
  assert.equal(dialogFileName('.app-review-readiness.json'), '.app-review-readiness.json');
  assert.equal(dialogFileName('.a:b~c.json'), '.a_b_c.json');
  assert.equal(dialogFileName('.con'), '.con');
  // Only one dot, and only before a name: these are spelled as a download spells them.
  for (const name of ['..x.json', '. x.json', '.', '..', 'con.png', 'trailing.png.', ' lead.png']) {
    assert.equal(dialogFileName(name), sanitizeFileName(name), JSON.stringify(name));
  }
  for (const name of ['.app-review-readiness.json', '..x.json', '.', 'con.png']) {
    assert.equal(dialogFileName(dialogFileName(name)), dialogFileName(name), JSON.stringify(name));
  }
});

test('no two files of one export share a name in the same folder', () => {
  const taken = new Set<string>();
  assert.equal(nameNotTaken('01_Home.png', taken), '01_Home.png');
  assert.equal(nameNotTaken('01_Home.png', taken), '01_Home_2.png');
  assert.equal(nameNotTaken('01_Home.png', taken), '01_Home_3.png');
  // One file to Windows and to macOS.
  assert.equal(nameNotTaken('01_HOME.png', taken), '01_HOME_4.png');
  // A numbered name that is taken already is passed over.
  assert.equal(nameNotTaken('02_Home_2.png', taken), '02_Home_2.png');
  assert.equal(nameNotTaken('02_Home.png', taken), '02_Home.png');
  assert.equal(nameNotTaken('02_Home.png', taken), '02_Home_3.png');
  // Each language has its own folder, so the same name there is another file.
  assert.equal(nameNotTaken('01_Home.png', taken, 'tr'), '01_Home.png');
  assert.equal(nameNotTaken('01_Home.png', taken, 'tr'), '01_Home_2.png');
  // The next export starts over.
  assert.equal(nameNotTaken('01_Home.png', new Set()), '01_Home.png');
});
