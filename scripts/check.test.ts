import { execFileSync, spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, test } from 'vitest';
import { type Note, verdict, wasStopped } from './check.ts';

describe('joining the next version', () => {
  const root = mkdtempSync(join(tmpdir(), 'cs-join-'));
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('GIT_')));
  const git = (...args: string[]) => execFileSync('git', args, { cwd: root, encoding: 'utf8', env }).trim();
  const save = (file: string, text: string) => { writeFileSync(join(root, file), text); git('add', '.'); git('commit', '-qm', file); };
  const join_ = () => spawnSync('node', ['scripts/join.ts', 'next'], { cwd: root, encoding: 'utf8', env });
  afterAll(() => rmSync(root, { recursive: true, force: true }));

  test('joins only code that passed as a whole, with everyone else’s work in it', () => {
    git('init', '-qb', 'next');
    git('config', 'user.email', 'steve@example.com');
    git('config', 'user.name', 'Steve');
    mkdirSync(join(root, 'scripts'));
    for (const file of ['join.ts', 'latest-release.ts']) cpSync(join(import.meta.dirname, file), join(root, 'scripts', file));
    // The real check takes minutes. This one passes unless a file called broken exists, and leaves the same mark.
    writeFileSync(join(root, 'scripts/check.ts'), `
      import { execFileSync } from 'node:child_process';
      import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
      export const passFor = (tree: string) => '.git/checked/' + tree;
      export const treeOf = (ref: string) => execFileSync('git', ['rev-parse', ref + '^{tree}'], { encoding: 'utf8' }).trim();
      if (import.meta.main) {
        if (existsSync('broken')) process.exit(1);
        mkdirSync('.git/checked', { recursive: true });
        writeFileSync(passFor(treeOf('HEAD')), '');
      }`);
    save('start', '1');
    git('switch', '-qc', 'work');
    save('broken', '1');
    const before = git('rev-parse', 'next');
    expect(join_().stderr).toContain('the full check failed');
    expect(git('rev-parse', 'next')).toBe(before);

    git('rm', '-q', 'broken');
    git('commit', '-qm', 'Fix');
    git('switch', '-q', 'next');
    save('theirs', '1');
    git('switch', '-q', 'work');
    writeFileSync(join(root, 'unsaved'), '1');
    expect(join_().stderr).toContain('Commit your changes first');
    rmSync(join(root, 'unsaved'));
    const done = join_();
    expect(done.stdout + done.stderr).toContain('Joined next');
    expect(git('rev-parse', 'next')).toBe(git('rev-parse', 'work'));
    expect(existsSync(join(root, 'theirs'))).toBe(true);

    // A release this version does not hold stops the join, even when the code itself would pass.
    git('switch', '-qc', 'hotfix', 'next~1');
    save('urgent', '1');
    git('tag', 'v2.0.1');
    git('switch', '-q', 'work');
    save('more', '1');
    expect(join_().stderr).toContain('v2.0.1 is released, but not all of it is here');
    expect(git('rev-parse', 'next')).not.toBe(git('rev-parse', 'work'));
  }, 60_000);
});

test('a step stopped at its limit or by a signal is told apart from one that found a fault', () => {
  expect([124, 137, 143, null].map(wasStopped)).toEqual([true, true, true, true]);
  expect([0, 1, 2].map(wasStopped)).toEqual([false, false, false]);
});

test('only a check where nothing failed is put down to a step that did not finish', () => {
  const end: Note = { spec: '(end)', title: '', outcome: 'ok' };
  const good: Note = { spec: 'a.spec.ts', title: 'a', outcome: 'ok' };
  const bad: Note = { ...good, outcome: 'failed' };
  const noBrowser = { browserOk: false, notes: [], runs: 4 };
  expect(verdict({ steps: [0, 1], ...noBrowser }), 'the build failed').toBe(1);
  expect(verdict({ steps: [0, 124], ...noBrowser }), 'the build was stopped').toBe(75);
  expect(verdict({ steps: [0, 0], browserOk: false, notes: [good, end], runs: 2 }), 'a part was killed').toBe(75);
  expect(verdict({ steps: [0, 0], browserOk: false, notes: [bad, end], runs: 2 }), 'a test failed, then a part was killed').toBe(1);
  expect(verdict({ steps: [0, 0], browserOk: false, notes: [good, end, bad, end], runs: 2 }), 'one failure, all finished').toBe(1);
  expect(verdict({ steps: [0, 0], browserOk: false, notes: [good, end, end], runs: 2 }), 'tests passed, but the run said no').toBe(1);
  expect(verdict({ steps: [1, 0], browserOk: false, notes: [good, end], runs: 2 }), 'a unit test failed and a part was killed').toBe(1);
});
