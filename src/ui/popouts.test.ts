import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import * as ts from 'typescript';
import { expect, test } from 'vitest';

function disclosures(path: string, code: string) {
  const source = ts.createSourceFile(path, code, ts.ScriptTarget.Latest);
  const hits: string[] = [];
  function visit(node: ts.Node) {
    if ((ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) &&
        node.tagName.getText(source) === 'details') {
      const { line } = source.getLineAndCharacterOfPosition(node.getStart(source));
      hits.push(path + ':' + (line + 1));
    }
    ts.forEachChild(node, visit);
  }
  visit(source);
  return hits;
}

test('Sheet controls open in pop-outs without an extra disclosure step', () => {
  const root = 'src/ui';
  const files = readdirSync(root, { recursive: true, encoding: 'utf8' })
    .filter(path => /\.[jt]sx$/.test(path));
  expect(files).toContain('workbench/CardSlot.tsx');
  const hits = files.flatMap(file => {
    const path = join(root, file);
    return disclosures(path, readFileSync(path, 'utf8'));
  });
  expect(hits, 'Replace native details with a pop-out').toEqual([]);
});

test('detects nested disclosure tags without matching comments or quoted examples', () => {
  const code = [
    '// <details />',
    'const example = "<details>";',
    'const view = <><details open>',
    '  <details />',
    '</details></>;',
  ].join('\n');
  expect(disclosures('example.tsx', code)).toEqual(['example.tsx:3', 'example.tsx:4']);
});
