/**
 * A new person is never handed one real person's training split. "Push" and "pull" are ordinary gym words, and
 * anyone's own plan may use them, so this only refuses them where the app itself offers them: as a label,
 * as the pair, on a blank sheet or in the example players.
 */
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import ts from 'typescript';
import { expect, it } from 'vitest';
import { createBlankSheet } from '../src/domain/blankSheet';
import { createDemoSheet } from '../src/domain/demoSheet';
import { createStarterSheet } from '../src/domain/seedSheet';

const ROOT = join(import.meta.dirname, '..');

/** Still offer the split until custom workout plans (CS-51) replace it. Remove each file as it is fixed; never add one. */
const BEING_REPLACED: string[] = [];

const LABEL = /^[●·\s]*(?:Push|Pull)(?:\s+(?:day|workout|session))?[:·\s]*$/;
const PAIR = /\bpush\b[\s,/&+]+(?:and\s+|or\s+|one\s+)*pull\b|\bpull\b[\s,/&+]+(?:and\s+|or\s+|one\s+)*push\b/i;
const offersSplit = (text: string) => LABEL.test(text) || PAIR.test(text);

function words(value: unknown): string[] {
  if (typeof value === 'string') return [value];
  return value && typeof value === 'object' ? Object.values(value).flatMap(words) : [];
}

/** Every piece of text in a source file: strings, the fixed parts of templates, and words between tags. */
function textsIn(source: string): string[] {
  const out: string[] = [];
  const visit = (n: ts.Node): void => {
    if (ts.isStringLiteralLike(n) || ts.isJsxText(n) || ts.isTemplateHead(n) || ts.isTemplateMiddle(n) || ts.isTemplateTail(n)) out.push(n.text);
    ts.forEachChild(n, visit);
  };
  visit(ts.createSourceFile('x.tsx', source, ts.ScriptTarget.Latest, false, ts.ScriptKind.TSX));
  return out;
}

it('knows an offered split from ordinary gym words', () => {
  for (const t of ['Pull', '● Push', ' · Push ', 'Push day', 'push, pull and legs', 'Push / Pull']) expect(offersSplit(t), t).toBe(true);
  for (const t of ['Push-up', 'Pull the bar to your chest', 'Push your hips back', 'when distractions pull you away', 'pull']) expect(offersSplit(t), t).toBe(false);
});

it('gives new and example sheets no push and pull split', () => {
  const day = '2026-12-23';
  expect(words([createBlankSheet(day), createStarterSheet(day), createDemoSheet(day)]).filter(offersSplit)).toEqual([]);
});

it('offers push and pull nowhere in the app', () => {
  const files = readdirSync(join(ROOT, 'src'), { recursive: true, encoding: 'utf8' })
    .filter((f) => /\.tsx?$/.test(f) && !/\.test\.|\.fixture\./.test(f)).map((f) => join('src', f));
  const offering = files.filter((f) => textsIn(readFileSync(join(ROOT, f), 'utf8')).some(offersSplit)).sort();
  expect(offering, 'Let people name their own workouts instead. A file that no longer offers the split comes off BEING_REPLACED').toEqual(BEING_REPLACED);
});
