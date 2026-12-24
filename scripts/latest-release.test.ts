import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { missingRelease } from './latest-release';

let repo: string;
// A commit hook sets these for its own repository.
const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('GIT_')));
const git = (...args: string[]) => execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', '-c', 'core.hooksPath=/dev/null', ...args], { cwd: repo, env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
const save = (text: string, name = 'app') => {
  writeFileSync(join(repo, name), text);
  git('add', '.');
  git('commit', '-qm', text);
};
/** As releases are made: the same files as `from`, in one commit with a history of its own. */
const release = (tag: string, from: string) => git('tag', '-a', tag, '-m', tag, git('commit-tree', '-m', tag, `${from}^{tree}`));

beforeEach(() => {
  repo = mkdtempSync(join(tmpdir(), 'latest-release-'));
  git('init', '-qb', 'next');
  save('one');
});
afterEach(() => rmSync(repo, { recursive: true, force: true }));

it('has nothing to say before the first release, or once the newest one is in', () => {
  expect(missingRelease('HEAD', repo)).toBeNull();
  release('v2.0.9', 'HEAD');
  save('two');
  expect(missingRelease('HEAD', repo)).toBeNull();
});

it('says which release is missing until it is merged, and knows 2.0.10 is newer than 2.0.9', () => {
  release('v2.0.9', 'HEAD');
  git('switch', '-qc', 'hotfix');
  save('help first', 'fix');
  release('v2.0.10', 'HEAD');
  git('switch', '-q', 'next');
  save('two');
  expect(missingRelease('HEAD', repo)).toMatch(/^v2\.0\.10 is released.*git merge [0-9a-f]{7,}$/);
  git('merge', '-q', '--no-edit', 'hotfix');
  expect(missingRelease('HEAD', repo)).toBeNull();
});
