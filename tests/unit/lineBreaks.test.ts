// Where the copy on header and search art is broken into lines: after a
// sentence or a comma, not after a word that belongs to the next, and never
// inside a word of a script that puts no spaces between them.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { breaksAnywhere, breaksCost, listItems, onOneLine, typedInPhrases, waysToBreak } from '@/lib/creative/lineBreaks';
import { evenLines, roughWidth, type Face } from '@/lib/creative/typeFit';

const FACE: Face = { fontFamily: 'Arial', fontWeight: '700', lineHeight: 1.1, tracking: 0 };

/** The way to break copy that reads best, or null when it has fewer words than lines. */
const best = (content: string, lines: number) => waysToBreak(content, lines, (line) => roughWidth(line, FACE))[0]?.content ?? null;

function readsAs(wanted: Record<string, string[]>): void {
  for (const [content, ways] of Object.entries(wanted)) {
    for (const way of ways) assert.equal(best(content, way.split('\n').length), way, `${JSON.stringify(content)} over ${way.split('\n').length}`);
  }
}

test('a browser without a word finder breaks these scripts by itself', () => {
  // The first test, because the word finder is looked up once.
  const all = Intl as { Segmenter?: unknown };
  const finder = all.Segmenter;
  delete all.Segmenter;
  try {
    assert.equal(breaksAnywhere('ゲームに変えよう'), true);
    assert.equal(breaksAnywhere('ท่าออกกำลัง'), true);
    assert.equal(breaksAnywhere('Level up'), false);
    // One word as far as anything here can tell, so no break is typed into it.
    assert.equal(best('ゲームに変えよう', 2), null);
    assert.equal(evenLines('ゲームに変えよう', 200, 700, FACE, 2), 'ゲームに変えよう');
  } finally {
    all.Segmenter = finder;
  }
  assert.equal(breaksAnywhere('ゲームに変えよう'), false);
  assert.equal(best('ゲームに変えよう', 2), 'ゲームに\n変えよう');
});

test('a line ends where a phrase does', () => {
  readsAs({
    'Plan faster, travel better': ['Plan faster,\ntravel better'],
    'Explore. Curate. Keep.': ['Explore.\nCurate.\nKeep.', 'Explore.\nCurate. Keep.'],
    'Turn AI art into a game': ['Turn AI art\ninto a game'],
    'Explore the world your way': ['Explore the world\nyour way', 'Explore\nthe world\nyour way'],
    // A short word can have the first line to itself, and no other.
    'Meet Someone Real': ['Meet\nSomeone Real'],
    'Create Your Wishlist': ['Create\nYour Wishlist'],
    // Closed by a quote mark, it is still the end of a sentence.
    '"Plan it." Then go outside': ['"Plan it."\nThen go outside'],
  });
});

test('a short word in capitals stays with the word it says something about', () => {
  readsAs({
    'Get paid to help AI agents': ['Get paid\nto help\nAI agents'],
    // A word that leads on still starts the next line, and copy all in
    // capitals or with every word capitalised is set as before.
    'Mit KI zum Erfolg': ['Mit KI\nzum Erfolg'],
    'SMS ON AUTOPILOT': ['SMS ON\nAUTOPILOT'],
    'Smart TV Remote': ['Smart TV\nRemote'],
  });
});

test('a line ends after a sentence or a comma, even where that leaves lines of other lengths', () => {
  readsAs({
    "Hey sunshine! I'll plan your glow, the safe way.": ["Hey sunshine!\nI'll plan your glow, the safe way."],
    'Almost! Say "sono andato"': ['Almost!\nSay "sono andato"'],
    'Plan trips, find stays, go anywhere.': ['Plan trips, find stays,\ngo anywhere.'],
    'Calories burned, workouts done, and progress in one view.': ['Calories burned, workouts done,\nand progress in one view.'],
  });
});

test('a sentence does not run on into a line while the others get one each, and a short word is not left alone', () => {
  readsAs({
    'See it, snap it, add it. From any photo or link!': ['See it,\nsnap it, add it.\nFrom any photo or link!'],
    'More than the numbers.': ['More\nthan the\nnumbers.'],
    // A short word may have the first line to itself, never a later one.
    'Start Investing Today': ['Start\nInvesting Today'],
    'Join two million careful people': ['Join\ntwo million\ncareful people'],
  });
});

test('a number stays with the word after it', () => {
  readsAs({
    'Ready in 4 seconds': ['Ready in\n4 seconds'],
    "You're 1,204 steps ahead": ["You're\n1,204 steps\nahead"],
  });
});

test('a no-break space ties the words on either side of it, and stays as it was typed', () => {
  // French puts one inside a number and a narrow one before "!", "?" and ":".
  const content = 'Plus de 10\u00a0000 recettes, prêtes en 5\u00a0minutes\u202f!';
  for (const lines of [2, 3, 4]) {
    const way = best(content, lines);
    assert.ok(way, `${lines} lines`);
    assert.equal(way.split('\n').length, lines);
    assert.equal(way.replace(/\n/g, ' '), content, way);
  }
  assert.equal(best(content, 2), 'Plus de 10\u00a0000 recettes,\nprêtes en 5\u00a0minutes\u202f!');
  // A number tied this way still stays with the word after it.
  assert.equal(best('Ready in 4\u00a0000 seconds', 2), 'Ready in\n4\u00a0000 seconds');
});

test('a no-break space and a name in Latin letters hold in copy without spaces as well', () => {
  // The reported cases: "毎日10 000歩" broke after its no-break space, and
  // "Apple Watchで運動" after "Apple".
  for (const content of ['毎日10\u00a0000歩', '毎日10\u2060000歩', 'Apple\u00a0Watchで運動']) {
    for (const way of waysToBreak(content, 2, (line) => roughWidth(line, FACE))) {
      assert.ok(!/[\u00a0\u2060]\n|\n[\u00a0\u2060]/u.test(way.content), JSON.stringify(way.content));
    }
  }
  assert.equal(best('毎日10\u00a0000歩', 2), '毎日\n10\u00a0000歩');
  assert.equal(best('Apple Watchで運動', 2), 'Apple Watchで\n運動');
  assert.equal(best('用 Apple Watch 记录运动', 2), '用 Apple Watch\n记录运动');
  // Copy in Latin letters only breaks between them as before.
  assert.equal(best('Apple Watch workouts', 2), 'Apple Watch\nworkouts');
});

test('a number grouped with plain spaces is not broken between its groups', () => {
  readsAs({ 'Gagnez 10 000 points chaque jour': ['Gagnez\n10 000 points\nchaque jour'] });
  for (const lines of [2, 3, 4]) assert.match(best('Join 2 000 000 readers today', lines) ?? '', /2 000 000/, `${lines} lines`);
});

test('a break typed inside a word costs more than one after a hyphen that stands for a later word', () => {
  assert.ok(breaksCost(['Eco-', 'friendly shopping']) > breaksCost(['Fitness-', 'und Ernährungs-App']));
  assert.ok(breaksCost(['Eco-', 'friendly shopping']) > breaksCost(['Eco-friendly', 'shopping']));
});

test('an article is not left at the end of a line, and a sign goes with the word after it', () => {
  readsAs({
    // "Explore the" and "Keep the" would make two evener lines.
    'Explore the world your way': ['Explore the world\nyour way'],
    'Keep the beat all day': ['Keep the beat\nall day'],
    'Jede Reise in der Tasche': ['Jede Reise\nin der Tasche'],
    'Toute la ville dans la poche': ['Toute la ville\ndans la poche'],
    'Crea una app en un minuto': ['Crea una app\nen un minuto'],
  });
  assert.equal(best('Health & Fitness', 2), 'Health\n& Fitness');
  assert.equal(best('Notes + Tasks', 2), 'Notes\n+ Tasks');
  // A dash or an arrow belongs to what it comes after.
  assert.equal(best('Scan → Share', 2), 'Scan →\nShare');
});

test('a word that was split over two lines is one again, unless its hyphen stands for a later word', () => {
  assert.equal(onOneLine('Eco-\nfriendly shopping'), 'Eco-friendly shopping');
  assert.equal(best('Eco-\nfriendly shopping', 2), 'Eco-friendly\nshopping');
  // "Fitness- und" is short for "Fitness-App und".
  for (const typed of ['Fitness-\nund Ernährungs-App', 'Fitness- und\nErnährungs-App', 'Fitness- und Ernährungs-App']) {
    assert.equal(onOneLine(typed), 'Fitness- und Ernährungs-App');
  }
  assert.equal(best('Fitness- und Ernährungs-App', 2), 'Fitness- und\nErnährungs-App');
  assert.equal(onOneLine('  Plan \n\n your week '), 'Plan your week');
});

test('breaks that came with the copy count when they are between phrases, and not when every word has its own line', () => {
  assert.equal(typedInPhrases('Achieve Your Goals\nOne Step at a Time'), true);
  assert.equal(typedInPhrases('Track\nevery\nhabit'), false);
  assert.equal(typedInPhrases('Track every habit'), false);
  // Evener one word later or earlier, but this is where the writer broke it.
  assert.equal(best('Level up your people skills in 5 minutes a day', 2), 'Level up your people\nskills in 5 minutes a day');
  assert.equal(best('Level up your people skills\nin 5 minutes a day', 2), 'Level up your people skills\nin 5 minutes a day');
  assert.equal(best('Track\nevery\nhabit\nin one\nplace', 2), 'Track every habit\nin one place');
});

test('a short list gives its items, and a sentence with a dot in it does not', () => {
  assert.deepEqual(listItems('Listen · Learn · Relax'), ['Listen', 'Learn', 'Relax']);
  assert.deepEqual(listItems('Scan receipts\n• Split bills'), ['Scan receipts', 'Split bills']);
  assert.equal(listItems('Every trip you ever took | all of it on one map'), null);
  assert.equal(listItems('Plan your week'), null);
});

test('Japanese is broken between its phrases, and goes on one line without a space', () => {
  readsAs({
    ゲームに変えよう: ['ゲームに\n変えよう'],
    '「AI」で音楽を作る': ['「AI」で\n音楽を作る'],
    '本当に使いたくなる\n家計アプリ': ['本当に使いたくなる\n家計アプリ', '本当に\n使いたくなる\n家計アプリ'],
  });
  assert.equal(onOneLine('本当に使いたくなる\n家計アプリ'), '本当に使いたくなる家計アプリ');
  // The dictionary cuts this word in pieces. A line never does.
  assert.equal(best('フィットネス', 2), null);
  // On one line these three would read as one word, so each break stays.
  assert.equal(best('聴く\n学ぶ\nくつろぐ', 2), null);
  assert.equal(best('聴く\n学ぶ\nくつろぐ', 3), '聴く\n学ぶ\nくつろぐ');
});

test('Chinese and Thai are broken between words, and never before one that belongs to the word ahead of it', () => {
  readsAs({
    把AI艺术变成游戏: ['把AI艺术\n变成游戏'],
    '实现你的目标\n一步一个脚印': ['实现你的目标\n一步一个脚印'],
    'ท่าออกกำลังที่ดีที่สุด\nสำหรับคุณ': ['ท่าออกกำลังที่ดีที่สุด\nสำหรับคุณ', 'ท่าออกกำลัง\nที่ดีที่สุด\nสำหรับคุณ'],
  });
  // 的 and ๆ hold on to what is before them.
  for (const way of waysToBreak('你真正会用的理财应用', 2, (line) => line.length)) assert.ok(!way.content.includes('\n的'), way.content);
  for (const way of waysToBreak('เรียนภาษามือแบบง่าย ๆ', 2, (line) => line.length)) assert.ok(!way.content.includes('\nๆ'), way.content);
});

test('a word that stands after the one it belongs to never starts a line', () => {
  const copy: Record<string, RegExp> = {
    'हर आदत को एक जगह में देखें': /\n(?:को|में)(?:\s|$)/,
    'ہر عادت کو ایک جگہ میں دیکھیں': /\n(?:کو|میں)(?:\s|$)/,
    'Her alışkanlık için tek bir uygulama': /\niçin(?:\s|$)/,
  };
  for (const [content, starts] of Object.entries(copy)) {
    for (const lines of [2, 3]) {
      const ways = waysToBreak(content, lines, (line) => line.length);
      assert.ok(ways.length > 0, content);
      for (const way of ways) assert.ok(!starts.test(way.content), JSON.stringify(way.content));
    }
  }
});

test('Vietnamese keeps the breaks it came with, because its words have spaces inside them', () => {
  // "ngôn ngữ" is one word in two syllables.
  assert.equal(best('Học ngôn ngữ\nmỗi ngày', 2), 'Học ngôn ngữ\nmỗi ngày');
  assert.equal(best('Theo dõi chi tiêu\ndễ dàng', 2), 'Theo dõi chi tiêu\ndễ dàng');
});

test('copy is broken for its column in as many lines as it takes there, and no more than its box has', () => {
  const content = 'Track every habit\nin one\nplace';
  const width = (line: string, glyph: number) => Math.ceil(roughWidth(line, FACE) * glyph) + 10;
  assert.equal(evenLines(content, 100, width('Track every habit in one place', 100), FACE, 3), 'Track every habit in one place');
  assert.equal(evenLines(content, 100, width('Track every habit in', 100), FACE, 3), 'Track every habit\nin one place');
  // With room for two lines it gets two, the narrowest way. It is drawn smaller to fit.
  assert.equal(evenLines(content, 100, width('habit in', 100), FACE, 2), 'Track every\nhabit in one place');
  // A word too wide for the column is broken by the browser, whatever is typed.
  assert.equal(evenLines('Internationalization rocks', 100, 400, FACE, 3), 'Internationalization rocks');
  // A paragraph has more ways than are worth going through.
  const long = Array.from({ length: 60 }, () => 'word').join(' ');
  assert.equal(best(long, 5), null);
  assert.equal(evenLines(long, 100, 4000, FACE, 5), long);
});
