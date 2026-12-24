import { expect, test } from 'vitest';
import { firstBad, present, settle } from './batch';
import { finished, mayRetry, notClean, passedAlone, stillToRun, type Note } from './check';

/** A pretend repository: `broken` branches break a test, `clash` ones do not merge, and `base` is broken already. */
function pretend(broken: string[], clash: string[] = [], base = false) {
  let now: string[] = [];
  const runs = { checks: 0, only: 0 };
  const bad = () => base || now.some((b) => broken.includes(b));
  return { runs, tools: {
    merge: (names: string[]) => { now = names.filter((b) => !clash.includes(b)); return names.filter((b) => clash.includes(b)); },
    check: () => { runs.checks++; return { ok: !bad(), failed: bad() ? ['a.spec.ts'] : [] }; },
    only: () => { runs.only++; return !bad(); },
  } };
}
const quiet = () => {};

test('one check when all is well, and a clash is left out', () => {
  const { tools, runs } = pretend([], ['c']);
  expect(settle(['a', 'b', 'c'], tools, quiet)).toEqual({ joined: ['a', 'b'], out: ['c'], ok: true });
  expect(runs).toEqual({ checks: 1, only: 0 });
});

test('finds each branch that breaks the batch and joins the rest', () => {
  const { tools, runs } = pretend(['c', 'g']);
  expect(settle(['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'], tools, quiet)).toEqual({ joined: ['a', 'b', 'd', 'e', 'f', 'h'], out: ['c', 'g'], ok: true });
  expect(runs.checks).toBe(3);
});

test('blames nobody when the next version was already broken', () => {
  expect(settle(['a', 'b'], pretend([], [], true).tools, quiet)).toEqual({ joined: [], out: [], ok: false });
});

test('halving finds the first bad step', () => {
  for (let bad = 1; bad <= 9; bad++) expect(firstBad(9, (n) => n < bad)).toBe(bad);
});

const picked = (...specs: string[]) => ({ specs, shared: [], unseen: [] });
test('an earlier full run spares only what the change cannot touch', () => {
  const specs = ['a', 'b', 'c'].map((s) => `tests/e2e/${s}.spec.ts`);
  const run = { commit: 'x', notClean: ['b.spec.ts'] };
  expect(stillToRun(run, ['src/ui/X.tsx'], picked('tests/e2e/a.spec.ts'), specs)).toEqual(specs.slice(0, 2));
  expect(stillToRun(run, ['tests/e2e/c.spec.ts'], picked(), specs)).toEqual(specs.slice(1));
  expect(stillToRun(run, ['src/ui/capabilities.ts'], { ...picked(), shared: ['src/ui/capabilities.ts'] }, specs)).toBeNull();
  expect(stillToRun(run, ['src/dev/fakeDriveHttp.ts'], { ...picked(), unseen: ['src/dev/fakeDriveHttp.ts'] }, specs)).toBeNull();
  expect(stillToRun(run, ['src/ui/theme.css'], picked(), specs)).toBeNull();
  expect(stillToRun(run, ['src/adapters/storage.ts'], picked(), specs)).toBeNull();
  expect(notClean([{ spec: 'a', title: '1', outcome: 'ok' }, { spec: 'a', title: '2', outcome: 'not run' }, { spec: 'b', title: '3', outcome: 'ok' }, { spec: 'b', title: '4', outcome: 'skipped' }])).toEqual(['a']);
});

const end = (outcome: Note['outcome'] = 'ok'): Note => ({ spec: '(end)', title: '', outcome });
const note = (title: string, outcome: Note['outcome'] = 'ok'): Note => ({ spec: 'a.spec.ts', title, project: 'p', outcome });
test('a part that died is never made up for by another part whose failure passes alone', () => {
  const failed = note('1', 'failed');
  expect(mayRetry([failed, end(), end()], 2)).toBe(true);
  expect(mayRetry([failed, end()], 2)).toBe(false);
  expect(mayRetry([failed, end(), end('not run')], 2)).toBe(false);
  expect(mayRetry([failed, note('2', 'not run'), end(), end()], 2)).toBe(false);
  expect(finished([note('1'), end()], 2)).toBe(false);
  expect(passedAlone([failed], [note('1'), end()])).toEqual([failed]);
  expect(passedAlone([failed], [note('1')])).toEqual([]);
  expect(passedAlone([failed], [end()])).toEqual([]);
  expect(passedAlone([failed], [note('1', 'skipped'), end()])).toEqual([]);
});

test('a test file a later branch adds is not looked for before it', () => {
  expect(present(['smoke.spec.ts', 'not-here-yet.spec.ts'])).toEqual(['smoke.spec.ts']);
});

test('an unsteady test blames nobody', () => {
  const { tools } = pretend(['b']);
  let first = true;
  const only = () => { if (first) { first = false; return true; } return tools.only(); };
  expect(settle(['a', 'b'], { ...tools, only }, quiet)).toEqual({ joined: [], out: [], ok: false });
});
