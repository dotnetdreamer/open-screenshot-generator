// Read-only boards (StaticArtboard, marked [data-artboard-surface]) give their
// devices no layer of their own in WebKit, the Mac app and Safari. With one,
// WebKit drew a card that sits over a phone under the phone, and Every device
// on Textferry took the Mac app's page from 1.2 GB to 5.4 GB (21 Dec 2026).
// The rule is a few lines in globals.css that an unrelated edit could drop or
// move out of the WebKit-only block, so this test holds it in place.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const css = fs
  .readFileSync(path.join(process.cwd(), 'src', 'app', 'globals.css'), 'utf8')
  .replace(/\/\*[\s\S]*?\*\//g, '');

/** The body of every `@supports <condition> { ... }` block, braces balanced. */
function supportsBlocks(source: string, condition: string): string[] {
  const head = `@supports ${condition}`;
  const blocks: string[] = [];
  for (let at = source.indexOf(head); at !== -1; at = source.indexOf(head, at + head.length)) {
    const open = source.indexOf('{', at);
    let depth = 0;
    for (let i = open; i < source.length; i += 1) {
      if (source[i] === '{') depth += 1;
      else if (source[i] === '}' && (depth -= 1) === 0) {
        blocks.push(source.slice(open + 1, i));
        break;
      }
    }
  }
  return blocks;
}

/** Each rule of a block with no nested blocks, as its selectors and its declarations. */
function rules(block: string): Array<{ selectors: string[]; body: string }> {
  return [...block.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({
    selectors: m[1].split(',').map((s) => s.trim().replace(/\s+/g, ' ')),
    body: m[2],
  }));
}

test('WebKit alone drops the device layers on read-only boards', () => {
  const target = '[data-artboard-surface] .device-container';
  const webkit = supportsBlocks(css, '(font: -apple-system-body)');
  const rule = webkit.flatMap(rules).find((r) => r.selectors.includes(target));
  assert.ok(rule, `globals.css has no "${target}" rule inside @supports (font: -apple-system-body)`);
  assert.match(rule.body, /will-change:\s*auto\s*!important/);

  // Chromium draws these boards right with the layers, and it was not
  // measured without them, so the selector appears nowhere outside that block.
  const count = (text: string) => text.split(target).length - 1;
  assert.equal(count(css), webkit.reduce((n, block) => n + count(block), 0), `"${target}" is used outside the WebKit block`);
});
