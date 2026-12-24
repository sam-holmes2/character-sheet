import { expect, test } from 'vitest';
import { linesRan } from '../tests/e2e/covered';
import { changedLines, needsEverything, pick } from './pick-tests';
import { buildMap, outOfSight, runs } from './test-map';

const specs = new Map([
  ['tests/e2e/a.spec.ts', `page.click('.cs-tabs'); page.getByRole('button', { name: 'Strike now' })`],
  ['tests/e2e/b.spec.ts', `page.click('.cs-tabs'); page.locator('.csm-toast')`],
  ['tests/e2e/c.spec.ts', `page.click('.cs-tabs')`],
  ['tests/e2e/d.spec.ts', `page.click('.other')`],
]);
const none = new Map<string, [number, number][]>();

test('without a map: edited tests, then those that look for what changed', () => {
  const by = (files: string[], near: string) => pick({ files, near, lines: none, map: null, specs }).specs;
  expect(by(['src/ui/Enemy.tsx', 'tests/e2e/d.spec.ts'], `+ <button className="cs-tabs">Strike now</button>`)).toEqual(['tests/e2e/d.spec.ts', 'tests/e2e/a.spec.ts', 'tests/e2e/b.spec.ts', 'tests/e2e/c.spec.ts']);
  expect(by(['src/ui/Toast.tsx'], `+ className="csm-toast"`)).toEqual(['tests/e2e/b.spec.ts']);
  expect(by(['README.md'], '')).toEqual([]);
});

test('with a map: every test that ran a changed line, unless nearly all of them do', () => {
  const map = buildMap('x', ['a', 'b', 'c', 'd'].map((s) => ({ spec: `${s}.spec.ts`, lines: ['src/x.ts:1', ...(s === 'd' ? ['src/x.ts:7', 'src/x.ts:8'] : [])] })));
  const by = (from: number, to: number, file = 'src/x.ts') => pick({ files: [file], near: '', lines: new Map([[file, [[from, to]]]]), map, specs });
  expect(by(8, 9).specs).toEqual(['tests/e2e/d.spec.ts']);
  expect(by(1, 1).specs).toEqual([]);
  expect(by(1, 1).shared).toEqual(['src/x.ts']);
  expect(by(1, 1, 'src/new.ts').unseen).toEqual(['src/new.ts']);
  // Added since the map was made, so its change has no old lines.
  expect(pick({ files: ['src/new.ts'], near: '', lines: none, map, specs }).unseen).toEqual(['src/new.ts']);
  // Lines nobody ran go by their neighbours.
  expect(by(20, 21).specs).toEqual(['tests/e2e/d.spec.ts']);
  expect(by(3, 4)).toEqual({ specs: [], unseen: [], shared: ['src/x.ts'] });
});

test('a test the map did not follow to its end always runs', () => {
  const notes = ['a', 'b', 'c', 'd'].map((s) => ({ spec: `${s}.spec.ts`, lines: ['src/x.ts:1', ...(s === 'd' ? ['src/x.ts:7'] : [])], cut: s === 'a' }));
  const map = buildMap('x', notes, ['b.spec.ts']);
  expect(map.specs).toEqual(['c.spec.ts', 'd.spec.ts']);
  expect(pick({ files: ['src/x.ts'], near: '', lines: new Map([['src/x.ts', [[7, 7]]]]), map, specs }).specs.sort()).toEqual(['a', 'b', 'd'].map((s) => `tests/e2e/${s}.spec.ts`));
  expect(outOfSight('const other = await context.newPage();')).toBe(true);
});

test('reads changed lines from a diff, and joins neighbours', () => {
  const diff = '--- a/src/x.ts\n+++ b/src/x.ts\n@@ -3 +3 @@ f\n-a\n+b\n@@ -10,0 +11,2 @@\n+c\n+d\n@@ -20,3 +23,0 @@\n-e\n--- /dev/null\n+++ b/src/y.ts\n@@ -0,0 +1 @@\n+z\n';
  expect([...changedLines(diff)]).toEqual([['src/x.ts', [[3, 3], [10, 11], [20, 22]]]]);
  expect(runs([3, 1, 2, 9])).toEqual([[1, 3], [9, 9]]);
});

test('an inner part that did not run is left out of what a test ran', () => {
  const ran = { functions: [{ ranges: [{ startOffset: 0, endOffset: 100, count: 1 }, { startOffset: 20, endOffset: 40, count: 0 }] }, { ranges: [{ startOffset: 50, endOffset: 60, count: 0 }] }] };
  const points = [5, 25, 45, 55, 70].map((at) => ({ at, line: `src/x.ts:${at}` }));
  expect([...linesRan(ran, points)]).toEqual(['src/x.ts:5', 'src/x.ts:45', 'src/x.ts:70']);
});

test('saved data, syncing, privacy and releases always need everything', () => {
  expect(needsEverything(['src/adapters/storage.ts', 'src/adapters/storage.test.ts', 'src/ui/theme.css', 'public/sw.js', 'tests/e2e/a.spec.ts', 'scripts/core-build.ts'])).toEqual(['src/adapters/storage.ts', 'public/sw.js', 'scripts/core-build.ts']);
});
