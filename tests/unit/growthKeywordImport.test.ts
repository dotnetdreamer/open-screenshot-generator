// Importing keywords from a file (keywordImport.ts): the encodings and
// separators spreadsheets save, the column names other tools write, files with
// no names at all, the countries a file can name, and what an import adds to a
// list that has only so much room. Growth's own Export CSV must read back in.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MAX_IMPORT_BYTES, decodeKeywordFile, importCountry, planKeywordImport, readKeywordFile, separatorOf } from '../../src/lib/growth/keywordImport';
import { MAX_KEYWORD_COUNTRIES, MAX_KEYWORDS, MAX_TERM_LENGTH, keywordsCsv, type KeywordDay } from '../../src/lib/growth/keywords';

const EMPTY_LIST = { terms: [], countries: [] };

function textOf(bytes: Uint8Array): string {
  const decoded = decodeKeywordFile(bytes);
  assert.ok('text' in decoded, `expected text, got ${JSON.stringify(decoded)}`);
  return decoded.text;
}

function plan(text: string, list: { terms: string[]; countries: string[] } = EMPTY_LIST) {
  return planKeywordImport(readKeywordFile(text), list);
}

test("Growth's own Export CSV reads back in: its keywords once each, its countries from their names", () => {
  const day = (date: string, rank: number | null): KeywordDay => ({ date, rank, total: 200 }) as KeywordDay;
  const history = new Map([
    ['US', new Map([['photo editor', [day('2026-12-03', 4), day('2026-12-04', 3)]], ['collage maker', [day('2026-12-04', null)]]])],
    ['GB', new Map([['photo editor', [day('2026-12-04', 9)]]])],
    ['KR', new Map([['photo editor', [day('2026-12-04', 12)]]])],
  ]);
  const csv = keywordsCsv(history, ['photo editor', 'collage maker'], ['US', 'GB', 'KR']);
  const file = readKeywordFile(textOf(new TextEncoder().encode(csv)));
  assert.equal(file.header, true);
  const result = planKeywordImport(file, { terms: [], countries: ['US'] });
  assert.deepEqual(result.terms, ['photo editor', 'collage maker']);
  assert.deepEqual(result.countries, ['GB', 'KR']);
  assert.deepEqual(result.unknownCountries, []);
});

test('a first line that could be a search stays a keyword, unless it names columns no search would', () => {
  // One column starting with "search": every line is a keyword.
  assert.deepEqual(plan('search\nlocation\nweather\n').terms, ['search', 'location', 'weather']);
  assert.equal(readKeywordFile('search\nlocation\n').header, false);
  // A country in the line makes it data, even beside a name like "Keywords".
  const pair = plan('keywords,US\nphoto editor,GB\n');
  assert.deepEqual(pair.terms, ['keywords', 'photo editor']);
  assert.deepEqual(pair.countries, ['US', 'GB']);
  // Words in two columns and no countries: lines of keywords, every cell read.
  assert.deepEqual(plan('search,query\nphoto,editor\n').terms, ['search', 'query', 'photo', 'editor']);
  // A name no search would be, or one beside another column's name, names the columns, and the file says which it read.
  const named = readKeywordFile('Search,Volume\nphoto,55\n');
  assert.deepEqual([named.header, named.columns], [true, { keyword: 'Search', country: null }]);
  assert.deepEqual(readKeywordFile('Keywords\nphoto\n').columns, { keyword: 'Keywords', country: null });
  assert.deepEqual(readKeywordFile('Term,Country\nphoto,DE\n').columns, { keyword: 'Term', country: 'Country' });
});

test("Growth's own export reads back in whole: a keyword with a comma stays one, and what has no ranks yet comes too", () => {
  const day = (date: string, rank: number | null): KeywordDay => ({ date, rank, total: 200 }) as KeywordDay;
  const history = new Map([['US', new Map([['puzzle', [day('2026-12-04', 3)]]])]]);
  // "brain game" has no rank anywhere yet, and the United Kingdom none at all.
  const result = plan(keywordsCsv(history, ['sudoku, offline', 'puzzle', 'brain game'], ['US', 'GB']));
  assert.deepEqual(result.terms, ['sudoku, offline', 'puzzle', 'brain game']);
  assert.deepEqual(result.countries, ['US', 'GB']);
});

test("Excel's Unicode text, UTF-16 with tabs, is read with and without its byte order mark", () => {
  const text = 'Search term\tCountry\r\nfoto editör\tDE\r\nmüzik\tTR\r\n';
  const utf16 = new Uint8Array(Buffer.from(text, 'utf16le'));
  for (const bytes of [new Uint8Array([0xff, 0xfe, ...utf16]), utf16]) {
    const result = plan(textOf(bytes));
    assert.deepEqual(result.terms, ['foto editör', 'müzik']);
    assert.deepEqual(result.countries, ['DE', 'TR']);
  }
  const bigEndian = new Uint8Array(Buffer.from(text, 'utf16le')).map((_, index, all) => all[index % 2 === 0 ? index + 1 : index - 1]);
  assert.deepEqual(plan(textOf(new Uint8Array([0xfe, 0xff, ...bigEndian]))).terms, ['foto editör', 'müzik']);
});

test('bytes that are not UTF-8 are read as Windows Latin 1, the way older Excel saves', () => {
  // "café" with é as the single byte 0xE9.
  assert.deepEqual(plan(textOf(new Uint8Array([0x63, 0x61, 0x66, 0xe9, 0x0a, 0x74, 0x65, 0x61]))).terms, ['café', 'tea']);
});

test('a spreadsheet, a picture, an empty file and one too big are refused, each with its reason', () => {
  assert.deepEqual(decodeKeywordFile(new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00])), { problem: 'spreadsheet' });
  assert.deepEqual(decodeKeywordFile(new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1])), { problem: 'spreadsheet' });
  assert.deepEqual(decodeKeywordFile(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d])), { problem: 'not-text' });
  assert.deepEqual(decodeKeywordFile(new Uint8Array([])), { problem: 'empty' });
  assert.deepEqual(decodeKeywordFile(new TextEncoder().encode(' \n\r\n ')), { problem: 'empty' });
  assert.deepEqual(decodeKeywordFile(new Uint8Array(MAX_IMPORT_BYTES + 1).fill(0x61)), { problem: 'too-big' });
});

test('the first row picks the separator, outside quotes, and a tie goes to tab, then comma', () => {
  assert.equal(separatorOf('Keyword;Popularity;Rank\nphoto;40;3'), ';');
  assert.equal(separatorOf('\n\nKeyword|Country\n'), '|');
  assert.equal(separatorOf('"photo, editor";US'), ';');
  assert.equal(separatorOf('Keyword,Rank (US; daily)'), ',');
  assert.equal(separatorOf('a\tb,c'), '\t');
  assert.equal(separatorOf('photo editor\ncollage'), null);
  // A quote inside a cell is a character of the cell, as rowsOf reads it.
  assert.equal(separatorOf('5" ruler;US'), ';');
});

test('a first keyword in quotes over two lines is one cell, so the separator and the countries are still found', () => {
  // The eighth audit's file: the first line ended inside the quotes, so it read as one column of keywords,
  // "king\",us" and "ludo star,gb" among them, with no country and no column to pick.
  for (const [separator, name] of [[',', 'comma'], [';', 'semicolon'], ['\t', 'tab'], ['|', 'bar']]) {
    const text = `"ludo\nking"${separator}US\nludo star${separator}GB\n`;
    assert.equal(separatorOf(text), separator, name);
    const file = readKeywordFile(text);
    assert.deepEqual(
      file.keywords.map((entry) => [entry.line, entry.term]),
      [
        [1, 'ludo king'],
        [3, 'ludo star'],
      ],
      name
    );
    assert.deepEqual(file.countries.map((entry) => [entry.line, entry.code]), [[1, 'US'], [3, 'GB']], name);
  }
  // With a header, as most tools write it.
  const named = readKeywordFile('Keyword,Country\n"ludo\nking",US\nludo star,GB\n');
  assert.deepEqual(named.keywords.map((entry) => entry.term), ['ludo king', 'ludo star']);
  assert.deepEqual(named.countries.map((entry) => entry.code), ['US', 'GB']);
});

test('separators inside quotes never pick the separator: a semicolon, tab or bar file with commas in its quoted keywords', () => {
  // The ninth audit's files. The commas inside the quotes split each row into
  // more cells than the file's own separator did, so the file was read at the
  // commas: seven keywords with "us" and "gb" among them for the semicolon
  // file, five with 'us "photo' among them for the tab file, and no country.
  for (const [separator, name] of [[';', 'semicolon'], ['\t', 'tab'], ['|', 'bar']]) {
    const text = `US${separator}"photo, editor, camera"\nGB${separator}"video, editor, filters"\n`;
    assert.equal(separatorOf(text), separator, name);
    const file = readKeywordFile(text);
    assert.deepEqual(file.keywords.map((entry) => entry.term), ['photo, editor, camera', 'video, editor, filters'], name);
    assert.deepEqual(file.countries.map((entry) => entry.code), ['US', 'GB'], name);
  }
  // The same the other way round: a comma file with semicolons in its quotes.
  const commas = 'US,"photo; editor; camera"\nGB,"video; filters; music"\n';
  assert.equal(separatorOf(commas), ',');
  assert.deepEqual(readKeywordFile(commas).countries.map((entry) => entry.code), ['US', 'GB']);
  // With no quotes, a tab file whose keywords have commas: only the tab gives every row the same cells.
  assert.equal(separatorOf('photo, editor, camera\tUS\nvideo, filters\tGB\n'), '\t');
  // A typed list split at its commas is still read that way, its lines of different lengths and all.
  assert.equal(separatorOf('photo, editor, camera\nvideo, filters\n'), ',');
});

test('quoted cells keep their separators, doubled quotes and line breaks, and line numbers count from the file', () => {
  const text = 'Keyword;Notes\n"photo; editor";"said ""best"""\n"long\nnote";x\n\n' + `"${'a'.repeat(MAX_TERM_LENGTH + 1)}";y\n`;
  const file = readKeywordFile(text);
  assert.deepEqual(
    file.keywords.map((entry) => [entry.line, entry.term]),
    // A cell of a table is one keyword, its separators and line breaks too.
    [[2, 'photo; editor'], [3, 'long note'], [6, 'a'.repeat(MAX_TERM_LENGTH + 1)]]
  );
  const result = planKeywordImport(file, EMPTY_LIST);
  assert.deepEqual(result.terms, ['photo; editor', 'long note']);
  assert.deepEqual(result.tooLong, [{ line: 6, term: 'a'.repeat(MAX_TERM_LENGTH + 1) }]);
});

test('column names are found however a tool writes them, and a file naming only its country column still has keywords', () => {
  assert.deepEqual(plan('Rank,Keyword (en-US),Country / Region\n3,Photo Editor,United States\n').terms, ['photo editor']);
  assert.deepEqual(plan('Rank,Keyword (en-US),Country / Region\n3,Photo Editor,United States\n').countries, ['US']);
  assert.deepEqual(plan('search_terms\tstorefront\nnote app\tjp\n').countries, ['JP']);
  // "Country" over a country names the columns; the keywords are the other column's, a cell each.
  const countryFirst = plan('Country,Word\nGermany,"fotos, bearbeiten"\n');
  assert.deepEqual(countryFirst.terms, ['fotos, bearbeiten']);
  assert.deepEqual(countryFirst.countries, ['DE']);
  assert.deepEqual(plan('Keyword,Country\n').terms, []);
});

test('with no column names, a table takes its keywords from the first column with words and its countries from a column of countries', () => {
  const result = plan('1,photo editor,US\n2,collage maker,GB\n3,photo editor,us\n');
  assert.deepEqual(result.terms, ['photo editor', 'collage maker']);
  assert.deepEqual(result.countries, ['US', 'GB']);
  const countryFirst = plan('DE\tfoto bearbeiten\nAT\tcollage\n');
  assert.deepEqual(countryFirst.terms, ['foto bearbeiten', 'collage']);
  assert.deepEqual(countryFirst.countries, ['DE', 'AT']);
  // One column of short words is keywords, even when every word is also a country code.
  assert.deepEqual(plan('ai\nus\n').terms, ['ai', 'us']);
});

test('a column of codes in small letters is keywords until the preview says otherwise, and codes in capitals or names are countries', () => {
  // ai, ar and id are searches as much as Anguilla, Argentina and Indonesia.
  const text = 'ai,chatbot\nar,room planner\nid,scanner\n';
  const guessed = readKeywordFile(text);
  assert.deepEqual(guessed.keywords.map((entry) => entry.term), ['ai', 'chatbot', 'ar', 'room planner', 'id', 'scanner']);
  assert.deepEqual(guessed.countries, []);
  assert.deepEqual(guessed.countryColumns, { indexes: [0], asCountries: false, codes: ['AI', 'AR', 'ID'] });
  const told = readKeywordFile(text, { asCountries: true });
  assert.deepEqual(planKeywordImport(told, EMPTY_LIST).terms, ['chatbot', 'room planner', 'scanner']);
  assert.deepEqual(planKeywordImport(told, EMPTY_LIST).countries, ['AI', 'AR', 'ID']);
  assert.deepEqual(told.countryColumns, { indexes: [0], asCountries: true, codes: ['AI', 'AR', 'ID'] });

  // Capitals are how exports write codes: countries, and the preview can still make them keywords.
  const capitals = 'AI,chatbot\nAR,room planner\nID,scanner\n';
  assert.deepEqual(plan(capitals).countries, ['AI', 'AR', 'ID']);
  assert.equal(readKeywordFile(capitals).countryColumns?.asCountries, true);
  assert.deepEqual(planKeywordImport(readKeywordFile(capitals, { asCountries: false }), EMPTY_LIST).terms, ['ai', 'chatbot', 'ar', 'room planner', 'id', 'scanner']);

  // A name or a locale in small letters is still a country, and the column comes second here.
  assert.deepEqual(plan('photo editor,germany\ncollage,at\n').countries, ['DE', 'AT']);
  assert.deepEqual(plan('photo editor\ten-us\nfoto\tde-de\n').countries, ['US', 'DE']);
  assert.deepEqual(readKeywordFile('photo editor,germany\ncollage,at\n').countryColumns?.indexes, [1]);
  // A file with a header names its columns, and has nothing to switch.
  assert.equal(readKeywordFile('Keyword,Country\nchatbot,ai\n').countryColumns, undefined);
});

test('a column of numbers beside the countries is the keywords, as games such as 2048 are searched for', () => {
  // The fourth audit's file: nothing in it has letters but the country codes.
  const text = '2048,US\n1111,GB\n';
  const read = readKeywordFile(text);
  assert.deepEqual(read.keywords.map((entry) => entry.term), ['2048', '1111']);
  assert.deepEqual(planKeywordImport(read, EMPTY_LIST).countries, ['US', 'GB']);
  assert.deepEqual(read.countryColumns, { indexes: [1], asCountries: true, codes: ['US', 'GB'] });
  assert.deepEqual(read.leftOut, []);
  // Read as keywords, the codes are the keywords and the numbers are named, to be added too.
  const codes = readKeywordFile(text, { asCountries: false });
  assert.deepEqual(codes.keywords.map((entry) => entry.term), ['us', 'gb']);
  assert.deepEqual(codes.leftOut, [{ index: 0, added: false, cells: ['2048', '1111'] }]);
  const both = readKeywordFile(text, { asCountries: false, added: [0] });
  assert.deepEqual(both.keywords.map((entry) => entry.term), ['2048', 'us', '1111', 'gb']);
  assert.deepEqual(both.leftOut, [{ index: 0, added: true, cells: ['2048', '1111'] }]);
  // Codes in small letters first: keywords, with the numbers named; as countries, the numbers are the keywords.
  const small = 'us,2048\ngb,1111\n';
  assert.deepEqual(readKeywordFile(small).keywords.map((entry) => entry.term), ['us', 'gb']);
  assert.deepEqual(readKeywordFile(small).leftOut, [{ index: 1, added: false, cells: ['2048', '1111'] }]);
  assert.deepEqual(readKeywordFile(small, { asCountries: true }).keywords.map((entry) => entry.term), ['2048', '1111']);
  // No letters anywhere: the first column, and the second named.
  const numbers = readKeywordFile('2048,12\n1010,7\n');
  assert.deepEqual(numbers.keywords.map((entry) => entry.term), ['2048', '1010']);
  assert.deepEqual(numbers.leftOut, [{ index: 1, added: false, cells: ['12', '7'] }]);
});

test('a table with no column names leaves no column out without saying so, and the preview can read it as keywords', () => {
  // A rank beside the keywords is left out, and named.
  const ranked = readKeywordFile('ludo,3\ncarrom,5\n');
  assert.deepEqual(ranked.keywords.map((entry) => entry.term), ['ludo', 'carrom']);
  assert.deepEqual(ranked.leftOut, [{ index: 1, added: false, cells: ['3', '5'] }]);
  // Lines of keywords as long as each other: the columns with words, and the numbers named.
  const lines = 'ludo king,ludo,3\ncarrom,carrom board,5\n';
  assert.deepEqual(readKeywordFile(lines).keywords.map((entry) => entry.term), ['ludo king', 'ludo', 'carrom', 'carrom board']);
  assert.deepEqual(readKeywordFile(lines).leftOut, [{ index: 2, added: false, cells: ['3', '5'] }]);
  assert.deepEqual(readKeywordFile(lines, { added: [2] }).keywords.map((entry) => entry.term), ['ludo king', 'ludo', '3', 'carrom', 'carrom board', '5']);
  // With countries, a second column of words is named too, each cell once.
  const notes = readKeywordFile('ludo,US,great\ncarrom,GB,great\n');
  assert.deepEqual(notes.keywords.map((entry) => entry.term), ['ludo', 'carrom']);
  assert.deepEqual(notes.leftOut, [{ index: 2, added: false, cells: ['great'] }]);
  // A column that isn't left out can't be added: the choice is ignored.
  assert.deepEqual(readKeywordFile('ludo,3\ncarrom,5\n', { added: [0, 7] }).keywords.map((entry) => entry.term), ['ludo', 'carrom']);
  // A header names its columns, and a file of one column has nothing else.
  assert.equal(readKeywordFile('Keyword,Rank\nludo,3\n').leftOut, undefined);
  assert.equal(readKeywordFile('ludo\ncarrom\n').leftOut, undefined);
});

test('a file of one line is a typed list with its countries taken out, so the guide\'s "2048,US" is 2048 in the United States', () => {
  // The fifth audit's file: one line, read before as the keywords 2048 and us.
  for (const text of ['2048,US', '2048,US\n', '2048\tUS\n']) {
    const read = readKeywordFile(text);
    assert.deepEqual(read.keywords.map((entry) => entry.term), ['2048'], text);
    assert.deepEqual(planKeywordImport(read, EMPTY_LIST).countries, ['US'], text);
    assert.deepEqual(read.countryColumns, { indexes: [1], asCountries: true, codes: ['US'] }, text);
    assert.deepEqual(read.leftOut, [], text);
  }
  // Two countries on the line are both countries, and the preview can read them as keywords.
  const two = readKeywordFile('2048,US,GB');
  assert.deepEqual(two.keywords.map((entry) => entry.term), ['2048']);
  assert.deepEqual(planKeywordImport(two, EMPTY_LIST).countries, ['US', 'GB']);
  assert.deepEqual(two.countryColumns, { indexes: [1, 2], asCountries: true, codes: ['US', 'GB'] });
  assert.deepEqual(readKeywordFile('2048,US,GB', { asCountries: false }).keywords.map((entry) => entry.term), ['2048', 'us', 'gb']);
  // Every other cell is a keyword, numbers too, as a store page's keyword field lists them.
  const field = readKeywordFile('ludo,board game,dice,2048');
  assert.deepEqual(field.keywords.map((entry) => entry.term), ['ludo', 'board game', 'dice', '2048']);
  assert.equal(field.countryColumns, undefined);
  assert.deepEqual(field.leftOut, []);
  assert.deepEqual(plan('ludo, chess, US').terms, ['ludo', 'chess']);
  assert.deepEqual(plan('ludo, chess, US').countries, ['US']);
  // "search, US" is a keyword and its country, as the comment on reading a first line says.
  assert.deepEqual([plan('search, US').terms, plan('search, US').countries], [['search'], ['US']]);
  // A code in small letters stays a keyword until the preview says otherwise.
  const small = readKeywordFile('ludo,in');
  assert.deepEqual(small.keywords.map((entry) => entry.term), ['ludo', 'in']);
  assert.deepEqual(small.countryColumns, { indexes: [1], asCountries: false, codes: ['IN'] });
  assert.deepEqual(plan('ludo,in').countries, []);
  assert.deepEqual(planKeywordImport(readKeywordFile('ludo,in', { asCountries: true }), EMPTY_LIST).countries, ['IN']);
  // A line of nothing but countries keeps one for a keyword, and a quoted cell stays whole.
  assert.deepEqual([plan('US,GB').terms, plan('US,GB').countries], [['gb'], ['US']]);
  assert.deepEqual([plan('"sudoku, offline",US').terms, plan('"sudoku, offline",US').countries], [['sudoku, offline'], ['US']]);
});

test('"global" and "worldwide" are no country only beside countries: in a keyword field they are keywords, and a column of them alone is named', () => {
  // The sixth audit's file of one line, read before as photo editor alone, with no way to get the other two back.
  const field = readKeywordFile('photo editor,global,worldwide');
  assert.deepEqual(field.keywords.map((entry) => entry.term), ['photo editor', 'global', 'worldwide']);
  assert.equal(field.countryColumns, undefined);
  assert.deepEqual(field.leftOut, []);
  assert.deepEqual(plan('vpn, all, any').terms, ['vpn', 'all', 'any']);
  // Beside a country they name no country: left out and named, and each can be read as keywords on its own.
  const beside = readKeywordFile('photo editor,US,global');
  assert.deepEqual(beside.keywords.map((entry) => entry.term), ['photo editor']);
  assert.deepEqual(beside.countryColumns, { indexes: [1], asCountries: true, codes: ['US'] });
  assert.deepEqual(beside.leftOut, [{ index: 2, added: false, cells: ['global'] }]);
  assert.deepEqual(planKeywordImport(beside, EMPTY_LIST).countries, ['US']);
  assert.deepEqual(readKeywordFile('photo editor,US,global', { asCountries: false }).keywords.map((entry) => entry.term), ['photo editor', 'us', 'global']);
  // The seventh audit's line: the preview offered photo editor in the United States, or four keywords and no
  // country, and nothing between. Now the third and fourth columns are named, and adding them keeps the country.
  const audit = 'photo editor,US,global,worldwide';
  assert.deepEqual([plan(audit).terms, plan(audit).countries], [['photo editor'], ['US']]);
  assert.deepEqual(readKeywordFile(audit).leftOut, [
    { index: 2, added: false, cells: ['global'] },
    { index: 3, added: false, cells: ['worldwide'] },
  ]);
  const added = planKeywordImport(readKeywordFile(audit, { added: [2, 3] }), EMPTY_LIST);
  assert.deepEqual([added.terms, added.countries], [['photo editor', 'global', 'worldwide'], ['US']]);
  const flipped = planKeywordImport(readKeywordFile(audit, { asCountries: false }), EMPTY_LIST);
  assert.deepEqual([flipped.terms, flipped.countries], [['photo editor', 'us', 'global', 'worldwide'], []]);
  // A line of a country and "global" keeps the word for a keyword, not the country.
  assert.deepEqual([plan('global,US').terms, plan('global,US').countries], [['global'], ['US']]);
  // In a column of countries, "global" adds no country, as before.
  const mixed = readKeywordFile('photo editor,US\ncamera,global\n');
  assert.deepEqual(mixed.keywords.map((entry) => entry.term), ['photo editor', 'camera']);
  assert.deepEqual(mixed.countryColumns, { indexes: [1], asCountries: true, codes: ['US'] });
  // In a table with a country column, a column of "Global" is left out and named too, apart from the countries.
  const both = 'ludo,US,Global\ncarrom,GB,Global\n';
  assert.deepEqual(readKeywordFile(both).countryColumns, { indexes: [1], asCountries: true, codes: ['US', 'GB'] });
  assert.deepEqual(readKeywordFile(both).leftOut, [{ index: 2, added: false, cells: ['Global'] }]);
  assert.deepEqual([plan(both).terms, plan(both).countries], [['ludo', 'carrom'], ['US', 'GB']]);
  const withGlobal = planKeywordImport(readKeywordFile(both, { added: [2] }), EMPTY_LIST);
  assert.deepEqual([withGlobal.terms, withGlobal.countries], [['ludo', 'global', 'carrom'], ['US', 'GB']]);
  const switched = readKeywordFile(both, { asCountries: false });
  assert.deepEqual(planKeywordImport(switched, EMPTY_LIST).terms, ['ludo', 'us', 'carrom', 'gb']);
  assert.deepEqual(switched.leftOut, [{ index: 2, added: false, cells: ['Global'] }]);
  // A line of countries and "global" alone keeps "global" for the keywords.
  assert.deepEqual([plan('US,GB,global').terms, plan('US,GB,global').countries], [['global'], ['US', 'GB']]);
  // With no country column, a column of "Global" is left out and named, and the preview can read it as keywords.
  const markets = 'photo editor,Global\ncamera,Global\n';
  assert.deepEqual(readKeywordFile(markets).keywords.map((entry) => entry.term), ['photo editor', 'camera']);
  assert.deepEqual(readKeywordFile(markets).leftOut, [{ index: 1, added: false, cells: ['Global'] }]);
  assert.deepEqual(planKeywordImport(readKeywordFile(markets, { added: [1] }), EMPTY_LIST).terms, ['photo editor', 'global', 'camera']);
  // "-" and "n/a" say nothing, so there is nothing to name.
  assert.deepEqual(readKeywordFile('ludo,n/a\ncarrom,-\n').keywords.map((entry) => entry.term), ['ludo', 'carrom']);
  assert.deepEqual(readKeywordFile('ludo,n/a\ncarrom,-\n').leftOut, []);
  assert.deepEqual(plan('ludo,n/a').terms, ['ludo']);
});

test('a table with two columns of countries reads both, and its keywords from the column left', () => {
  const read = readKeywordFile('2048,US,GB\n1111,DE,FR\n');
  assert.deepEqual(read.keywords.map((entry) => entry.term), ['2048', '1111']);
  assert.deepEqual(planKeywordImport(read, EMPTY_LIST).countries, ['US', 'GB', 'DE', 'FR']);
  assert.deepEqual(read.countryColumns, { indexes: [1, 2], asCountries: true, codes: ['US', 'DE', 'GB', 'FR'] });
  // Codes in capitals beside a column in small letters: only the capitals are offered as countries.
  const mixed = readKeywordFile('ludo,US,de\nchess,GB,fr\n');
  assert.deepEqual(mixed.countryColumns?.indexes, [1]);
  assert.deepEqual(mixed.leftOut, [{ index: 2, added: false, cells: ['de', 'fr'] }]);
});

test('a typed list, one line of keywords or lines of different lengths, makes every cell a keyword', () => {
  assert.deepEqual(plan('photo, editor, camera').terms, ['photo', 'editor', 'camera']);
  assert.deepEqual(plan('photo editor, collage\nfilters\n').terms, ['photo editor', 'collage', 'filters']);
  assert.deepEqual(plan('photo editor\n  \ncollage maker\n').terms, ['photo editor', 'collage maker']);
  assert.deepEqual(plan('写真，編集、カメラ').terms, ['写真', '編集', 'カメラ']);
});

test('a country can be a code, a three letter code, a name, a flag or a locale, and UK is the United Kingdom', () => {
  assert.equal(importCountry('de'), 'DE');
  assert.equal(importCountry('DEU'), 'DE');
  assert.equal(importCountry('Germany'), 'DE');
  assert.equal(importCountry('Korea, Republic of'), 'KR');
  assert.equal(importCountry(String.fromCodePoint(0x1f1e9, 0x1f1ea)), 'DE');
  assert.equal(importCountry('en-GB'), 'GB');
  assert.equal(importCountry('pt_BR'), 'BR');
  assert.equal(importCountry('UK'), 'GB');
  assert.equal(importCountry('Deutschland'), null);
  assert.equal(importCountry('ZZ'), null);
  const result = plan('Keyword,Country\nphoto,"Korea, Republic of"\nvideo,"FR, IT"\nmusic,Narnia\nradio,narnia\nnews,Worldwide\n');
  assert.deepEqual(result.countries, ['KR', 'FR', 'IT']);
  assert.deepEqual(result.unknownCountries, ['Narnia']);
});

test('an import fills the room the list has and names the rest: tracked already, past the limit, too many countries', () => {
  const tracked = Array.from({ length: MAX_KEYWORDS - 2 }, (_, index) => `kept ${index}`);
  const countries = ['US', 'GB', 'DE'];
  const result = plan('Keyword,Country\nkept 0,US\nnew one,FR\nnew two,IT\nnew three,ES\nnew one,JP\n', { terms: tracked, countries });
  assert.deepEqual(result.already, ['kept 0']);
  assert.deepEqual(result.terms, ['new one', 'new two']);
  assert.deepEqual(result.overLimit, ['new three']);
  assert.equal(MAX_KEYWORD_COUNTRIES - countries.length, 2);
  assert.deepEqual(result.countries, ['FR', 'IT']);
  assert.deepEqual(result.countriesOverLimit, ['ES', 'JP']);
});
