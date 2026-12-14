// Copied from github.com/dotnetdreamer/claude-seo osg/checks/llms.ts at 2b79138de036.
// Change it there and run npm run sync:seo-checks. Edits here are lost on the next sync.

// llms.txt the way Lighthouse 13.8 judges it (scripts/agentic_check.py,
// _lighthouse_llms_txt). llmstxt.org is a community proposal, not a
// standard, and Google Search ignores the file; Lighthouse checks it.
//
// Lighthouse is JavaScript, so its H1, link and HTML tests use JavaScript's
// whitespace and line ends; the script writes those out as classes, and so
// does this, so every browser gives the same answer whatever Unicode it has.
// The summary and H2 notes are the script's own, with Python's whitespace.

import { PY_LINE_START_TEST, PY_NOT_SPACE, PY_SPACE, PY_SPACE_NOT_NEWLINE, pyLower, pyLstrip, pySplitLines, pyStrip } from './py';

export interface LlmsVerdict {
  lighthouse: 'pass' | 'fail' | 'not-applicable';
  errors: string[];
  notes: string[];
}

// JavaScript's \s (_JS_WS), and the same without some line ends.
const JS_WS = '\\t\\n\\v\\f\\r \\u00a0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000\\ufeff';
const JS_WS_NO_CRLF = '\\t\\v\\f \\u00a0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000\\ufeff';
const JS_WS_NO_LINE_END = '\\t\\v\\f \\u00a0\\u1680\\u2000-\\u200a\\u202f\\u205f\\u3000\\ufeff';
const JS_LINE_END = '\\n\\r\\u2028\\u2029';

// Lighthouse's /^[^\S\r\n]*#[^\S\r\n]+.+/m: a line start (after any JavaScript line end), its spaces, "#", one
// separator, and then a character that ends no line, maybe after more U+2028 or U+2029. Only ever test()ed,
// so the line start may take the line end before it.
const H1 = new RegExp(`(?:^|[${JS_LINE_END}])[${JS_WS_NO_LINE_END}]*#[${JS_WS_NO_CRLF}][\\u2028\\u2029]*[^${JS_LINE_END}]`);
// Lighthouse's /\[[^[\]\r\n]+\]\([^)\r\n]+\)/, read in one pass (hasMarkdownLink).
const LINK_HEAD = /\[[^[\]\r\n]+\]\((?=[^)\r\n])/g;
const LINK_STOP = /[)\r\n]/g;
// The script's notes, with re.M in Python's terms: ^ after "\n" only, its whitespace.
const SUMMARY = new RegExp(`${PY_LINE_START_TEST}${PY_SPACE_NOT_NEWLINE}*>${PY_SPACE}+${PY_NOT_SPACE}`);
const H2 = new RegExp(`${PY_LINE_START_TEST}${PY_SPACE_NOT_NEWLINE}*##${PY_SPACE}+${PY_NOT_SPACE}`);
// Lighthouse's HTML_DOCUMENT_RE and HTML_START_TAG_RE: JavaScript's \s, ASCII case.
const asciiCase = (word: string) => word.replace(/[a-z]/g, (letter) => `[${letter}${letter.toUpperCase()}]`);
const HTML_DOCUMENT = new RegExp(`^[${JS_WS}]*<(?:!${asciiCase('doctype')}[${JS_WS}]+${asciiCase('html')}|${asciiCase('html')})(?![A-Za-z0-9_])`);
const HTML_START_TAG = new RegExp(
  `^[${JS_WS}]*<(?:${['!doctype', 'html', 'head', 'body', 'meta', 'title', 'script', 'style', 'link'].map(asciiCase).join('|')})(?![A-Za-z0-9_])`
);

/** What the script says when the file is an HTML page (LLMS_HTML_ERROR). */
export const LLMS_HTML_ERROR = 'served an HTML page instead of the llms.txt file (a fallback page for a missing file, or a CDN or bot challenge page)';

/**
 * Lighthouse's link test in linear time (_llms_has_markdown_link): the head
 * "[text](" and one more character that isn't ")", CR or LF, then the first
 * ")", CR or LF after it must be a ")". Heads come in order, so that stop is
 * reused until a head starts past it.
 */
function hasMarkdownLink(content: string): boolean {
  if (!content.includes('](')) return false;
  let stop = -1;
  LINK_HEAD.lastIndex = 0;
  for (let head = LINK_HEAD.exec(content); head; head = LINK_HEAD.exec(content)) {
    const start = head.index + head[0].length + 1;
    if (start > stop) {
      LINK_STOP.lastIndex = start;
      const found = LINK_STOP.exec(content);
      // No stop character later, so no later head can close either.
      if (!found) return false;
      stop = found.index;
    }
    if (content[stop] === ')') return true;
  }
  return false;
}

/** For the parity tests (regexes.test.ts): what _LLMS_LH_H1, _SUMMARY and _H2 find, and the link test. */
export function llmsLineTests(text: string): [boolean, boolean, boolean, boolean] {
  return [H1.test(text), SUMMARY.test(text), H2.test(text), hasMarkdownLink(text)];
}

/**
 * Lighthouse 13.8.0's llms-txt audit. `content` is the body of a 2xx answer,
 * null when there was none. `contentType` lets an answer that says it's HTML
 * fail on any HTML start tag, as Lighthouse does.
 */
export function lighthouseLlmsTxt(status: number | null, content: string | null, contentType: string | null = null): LlmsVerdict {
  if (status === null) return { lighthouse: 'fail', errors: ['fetch failed'], notes: [] };
  if (status >= 500 || status === 429) return { lighthouse: 'fail', errors: [`HTTP ${status}`], notes: [] };
  if (status >= 400) return { lighthouse: 'not-applicable', errors: [], notes: [`HTTP ${status}`] };
  if (content === null) return { lighthouse: 'fail', errors: ['fetch returned no content'], notes: [] };
  if (HTML_DOCUMENT.test(content) || (pyLower(contentType ?? '').includes('html') && HTML_START_TAG.test(content))) {
    return { lighthouse: 'fail', errors: [LLMS_HTML_ERROR], notes: ['served HTML, not Markdown (likely a soft 404 or a bot challenge)'] };
  }
  const errors: string[] = [];
  if (!H1.test(content)) errors.push('missing an H1 header ("# Title")');
  if (!hasMarkdownLink(content)) errors.push('contains no Markdown links');
  // Lighthouse counts String.prototype.length: UTF-16 code units.
  if (content.length < 50) errors.push('shorter than 50 characters');
  const notes: string[] = [];
  const lines = pySplitLines(content).filter((line) => pyStrip(line));
  if (lines.length && !pyLstrip(lines[0]).startsWith('# ')) notes.push('llmstxt.org expects the H1 to be the first line');
  if (!SUMMARY.test(content)) notes.push("no blockquote summary ('> ...') as llmstxt.org recommends");
  if (!H2.test(content)) notes.push('no H2 sections grouping the links');
  return { lighthouse: errors.length ? 'fail' : 'pass', errors, notes };
}
