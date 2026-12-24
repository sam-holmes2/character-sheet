import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import * as ts from 'typescript';
import { expect, it } from 'vitest';

/** Being changed on other branches. Take a file out once its requests have a limit. */
const WAITING = ['ui/workbench/CardSlot.tsx'];

/** Lines that call fetch without a `signal`. A signal passed in by the caller counts. */
function endless(path: string, code: string): string[] {
  const source = ts.createSourceFile(path, code, ts.ScriptTarget.Latest, true);
  const hits: string[] = [];
  const visit = (node: ts.Node) => {
    if (ts.isCallExpression(node) && /(^|\.)fetch(Impl)?$/.test(node.expression.getText(source))) {
      const options = node.arguments[1];
      const limited = options && ts.isObjectLiteralExpression(options) && options.properties.some((p) => p.name?.getText(source) === 'signal');
      if (!limited) hits.push(`${path}:${source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1}`);
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return hits;
}

it('gives every request a time limit, so nothing waits forever on a stalled connection', () => {
  const files = readdirSync('src', { recursive: true, encoding: 'utf8' }).filter((f) => /\.tsx?$/.test(f) && !/\.test\.tsx?$/.test(f));
  const hits = files.flatMap((f) => {
    const code = readFileSync(join('src', f), 'utf8');
    return code.includes('fetch') ? endless(f, code) : [];
  });
  expect(hits.filter((h) => !WAITING.some((w) => h.startsWith(`${w}:`))), 'Add signal: AbortSignal.timeout(ms) and say what happened when it runs out').toEqual([]);
  expect(WAITING.filter((w) => !hits.some((h) => h.startsWith(`${w}:`))), 'These have limits now, so take them off the waiting list').toEqual([]);
});

it('sees a request with no limit, and not one that has it', () => {
  expect(endless('a.ts', "fetch('/x');\nfetch('/x', { signal });\nthis.fetchImpl(url, { ...init });")).toEqual(['a.ts:1', 'a.ts:3']);
});
