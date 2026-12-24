import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { alreadyPublic, keptOff, packName, screeningInputs, setupScript, treeFiles } from './cloud-pack.ts';

const rows = (...files: string[]) => treeFiles(files.map((f) => `100644 blob ${f.replace(' ', '\t')}\0`).join(''));

const run = (repo: string, ...args: string[]) => execFileSync('git', ['-c', 'user.name=a', '-c', 'user.email=a@example.com', '-c', 'core.hooksPath=/dev/null', ...args], { cwd: repo, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
it('refuses a branch holding work that is kept here, copied commits included, but not what it only shares', () => {
  const repo = mkdtempSync(join(tmpdir(), 'cs-kept-'));
  const g = (...args: string[]) => run(repo, ...args);
  const add = (name: string) => { writeFileSync(join(repo, name), `${name}\n`); g('add', name); g('commit', '-qm', name); };
  g('init', '-q', '-b', 'main'); add('base');
  g('checkout', '-qb', 'shared'); add('common');
  g('checkout', '-qb', 'kept'); add('secret');
  g('checkout', '-qb', 'copied', 'main'); add('own'); g('cherry-pick', 'kept');
  g('checkout', '-qb', 'fine', 'shared'); add('other');
  const list = 'kept # why\n^main\n^shared\n';
  expect(keptOff(repo, 'copied', list).map((l) => l.replace(/^\S+ /, ''))).toEqual(['secret']);
  expect(keptOff(repo, 'fine', list)).toEqual([]);
  expect(keptOff(repo, 'kept', '# nothing\n')).toEqual([]);
  rmSync(repo, { recursive: true });
});

describe('packing a branch for tests on another computer', () => {
  it('refuses to pack when the private screening lists are missing', () => {
    expect(() => screeningInputs('/nowhere', '/nowhere', null)).toThrow(/REFUSED.*6 missing/);
  });

  it('leaves out only files under public/ that match the public release exactly', () => {
    const branch = rows('aa public/a b.webp', 'b2 public/b.webp', 'cc src/c.ts');
    const release = rows('aa public/a b.webp', 'b1 public/b.webp', 'cc src/c.ts');
    expect(alreadyPublic(branch, release)).toEqual([['public/a b.webp', 'aa']]);
  });

  it('names the pack after the branch and version, and checks what it fetches', () => {
    expect(packName('claude/joined-next', '2e360e1abc')).toBe('cs-joined-next-2e360e1');
    expect(setupScript('v1', 'https://example.com/x.git')).toMatch(/--branch v1 https:\/\/example\.com\/x\.git[\s\S]*hash-object/);
  });
});
