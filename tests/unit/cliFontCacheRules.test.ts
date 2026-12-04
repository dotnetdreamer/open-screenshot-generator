// The CLI's font cache keeps a stylesheet or a font file from Google Fonts and
// nothing else (cli/src/browser/fontCacheRules.ts). An error it kept was every
// later run's answer: one 503 for the stylesheet, and each warm after it
// asked Google for nothing and said it was done, with no faces.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { worthKeeping } from '../../cli/src/browser/fontCacheRules';

const SHEET = 'https://fonts.googleapis.com/css2?family=Roboto:wght@400&display=swap';
const FACE = 'https://fonts.gstatic.com/s/roboto/v51/KFOMCnqEu92Fr1ME7kSn66aGLdTylUAMQXC89YmC2DPNWubEbVmZiAr0klQmz24O0g.woff2';

test("Google's own answers are kept, as it sends them", () => {
  // Measured: the sheet comes as text/css; charset=utf-8, a face as font/woff2.
  assert.equal(worthKeeping(SHEET, 200, 'text/css; charset=utf-8'), true);
  assert.equal(worthKeeping(FACE, 200, 'font/woff2'), true);
});

test('an error is never kept, whatever it says it is', () => {
  for (const status of [301, 304, 400, 403, 404, 429, 500, 503]) {
    assert.equal(worthKeeping(SHEET, status, 'text/css; charset=utf-8'), false, `the sheet at ${status}`);
    assert.equal(worthKeeping(FACE, status, 'font/woff2'), false, `a face at ${status}`);
  }
});

test("a page that isn't a stylesheet or a font is not kept, a sign-in page say", () => {
  assert.equal(worthKeeping(SHEET, 200, 'text/html; charset=utf-8'), false);
  assert.equal(worthKeeping(FACE, 200, 'text/html; charset=UTF-8'), false);
  // Each host's kind only.
  assert.equal(worthKeeping(SHEET, 200, 'font/woff2'), false);
  assert.equal(worthKeeping(FACE, 200, 'text/css'), false);
  assert.equal(worthKeeping('https://example.com/font.woff2', 200, 'font/woff2'), false);
  assert.equal(worthKeeping('not a url', 200, 'font/woff2'), false);
});
