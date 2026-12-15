// `npm run dev` and `tauri:dev` compile with Turbopack. Next 15.2's takes a
// loop whose body always ends in a return or a throw for the end of the
// function, and leaves the imports used after the loop undefined: the code
// throws a ReferenceError there. `next build` uses webpack and is fine, so
// only the dev app breaks. On 2026-12-15 it made the SEO check skip every page
// with a picture in a button or link. Put the return inside an if instead.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import type { Node, SourceFile, Statement } from 'typescript';

const repo = process.cwd();
// Loaded from the repo at run time, not bundled into the test.
const ts = createRequire(path.join(repo, 'package.json'))('typescript') as typeof import('typescript');

/** Whether a statement always leaves the function, however it runs. */
function alwaysLeaves(node: Statement | undefined): boolean {
  if (!node) return false;
  if (ts.isReturnStatement(node) || ts.isThrowStatement(node)) return true;
  if (ts.isBlock(node)) return node.statements.some(alwaysLeaves);
  return ts.isIfStatement(node) && alwaysLeaves(node.thenStatement) && alwaysLeaves(node.elseStatement);
}

function importedNames(source: SourceFile): Set<string> {
  const names = new Set<string>();
  for (const statement of source.statements) {
    const clause = ts.isImportDeclaration(statement) ? statement.importClause : undefined;
    if (!clause || clause.isTypeOnly) continue;
    if (clause.name) names.add(clause.name.text);
    const bindings = clause.namedBindings;
    if (bindings && ts.isNamespaceImport(bindings)) names.add(bindings.name.text);
    else if (bindings) for (const one of bindings.elements) if (!one.isTypeOnly) names.add(one.name.text);
  }
  return names;
}

/** Every import used after such a loop, as "line: name". */
function lostImports(file: string, text: string): string[] {
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
  const imported = importedNames(source);
  const lost: string[] = [];
  const uses = (node: Node): void => {
    if (ts.isIdentifier(node) && imported.has(node.text) && !(ts.isPropertyAccessExpression(node.parent) && node.parent.name === node)) {
      lost.push(`${source.getLineAndCharacterOfPosition(node.getStart()).line + 1}: ${node.text}`);
    }
    ts.forEachChild(node, uses);
  };
  const visit = (node: Node): void => {
    const loop = ts.isForOfStatement(node) || ts.isForInStatement(node) || ts.isForStatement(node) || ts.isWhileStatement(node);
    if (loop && alwaysLeaves(node.statement) && (ts.isBlock(node.parent) || ts.isSourceFile(node.parent))) {
      const after = node.parent.statements;
      for (const statement of after.slice(after.indexOf(node) + 1)) uses(statement);
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return lost;
}

function* sourceFiles(dir: string): Generator<string> {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) yield* sourceFiles(full);
    else if (/\.tsx?$/.test(entry.name)) yield full;
  }
}

test('the check finds an import used after a loop that always returns, and only that', () => {
  const head = "import { a } from './a';\n";
  assert.deepEqual(lostImports('x.ts', `${head}function f(l: number[]) { for (const n of l) { if (n) continue; return 1; } return a(l); }`), ['2: a']);
  assert.deepEqual(lostImports('x.ts', `${head}function f(l: number[]) { for (const n of l) { if (!n) return 1; } return a(l); }`), []);
  assert.deepEqual(lostImports('x.ts', `${head}function f(l: number[]) { for (const n of l) { if (n) continue; return a(n); } return null; }`), []);
});

test('no import in src/ is used after a loop that always returns, where Turbopack loses it', () => {
  const found: string[] = [];
  for (const file of sourceFiles(path.join(repo, 'src'))) {
    for (const use of lostImports(file, fs.readFileSync(file, 'utf8'))) found.push(`${path.relative(repo, file)}:${use}`);
  }
  assert.deepEqual(found, []);
});
