import { mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { missingCoreExports, notPassed, overlayTestFiles, unlinkedOverlay } from './overlayTests';

const tree = () => {
  const base = mkdtempSync(join(tmpdir(), 'overlay-'));
  const main = join(base, 'main');
  mkdirSync(join(main, '.git'), { recursive: true });
  mkdirSync(join(main, 'personal', 'plugin'), { recursive: true });
  mkdirSync(join(main, 'personal', 'public-export', 'repo'), { recursive: true });
  writeFileSync(join(main, 'personal', 'a.test.ts'), '');
  writeFileSync(join(main, 'personal', 'plugin', 'b.test.ts'), '');
  writeFileSync(join(main, 'personal', 'plugin', 'b.ts'), '');
  writeFileSync(join(main, 'personal', 'public-export', 'repo', 'c.test.ts'), '');
  const wt = join(base, 'wt');
  mkdirSync(wt);
  return { main, wt };
};

describe('private add-on tests in every checkout', () => {
  it('finds every add-on test, through a link too, and never the exported copy', () => {
    const { main, wt } = tree();
    expect(overlayTestFiles(main)).toEqual(['personal/a.test.ts', 'personal/plugin/b.test.ts']);
    symlinkSync(join(main, 'personal'), join(wt, 'personal'));
    expect(overlayTestFiles(wt)).toEqual(['personal/a.test.ts', 'personal/plugin/b.test.ts']);
  });

  it('names the main checkout add-on when a worktree has none linked, and nothing for a plain clone', () => {
    const { main, wt } = tree();
    expect(unlinkedOverlay(wt, join(main, '.git'))).toBe(join(main, 'personal'));
    expect(unlinkedOverlay(main, '.git')).toBeNull();
    expect(unlinkedOverlay(wt, join(wt, '.git'))).toBeNull();
    symlinkSync(join(main, 'personal'), join(wt, 'personal'));
    expect(unlinkedOverlay(wt, join(main, '.git'))).toBeNull();
  });

  it('counts a file that failed to load or never ran as not passed', () => {
    const root = '/r';
    const expected = ['personal/a.test.ts', 'personal/b.test.ts', 'personal/c.test.ts'];
    expect(notPassed(expected, [{ name: '/r/personal/a.test.ts', status: 'passed' }, { name: '/r/personal/b.test.ts', status: 'failed' }], root))
      .toEqual(['personal/b.test.ts', 'personal/c.test.ts']);
  });

  it('names what the add-on imports from the core that the core does not export', async () => {
    const root = mkdtempSync(join(tmpdir(), 'overlay-exports-'));
    mkdirSync(join(root, 'src', 'domain'), { recursive: true });
    mkdirSync(join(root, 'personal', 'plugin'), { recursive: true });
    writeFileSync(join(root, 'src', 'domain', 'cards.ts'), 'export const kept = 1;\nexport type Shape = { a: number };\n');
    const core = '@cs-core'; // kept apart from the paths, so check:boundary does not read these lines as real imports
    writeFileSync(join(root, 'personal', 'plugin', 'cards.ts'),
      `import { kept, gone, type Shape } from '${core}/domain/cards';\nexport { kept as again } from '${core}/domain/cards';\nimport { x } from '${core}/domain/nowhere';\nexport const all: [number, unknown, Shape?, unknown?] = [kept, gone, undefined, x];\n`);
    expect(await missingCoreExports(root)).toEqual([
      'personal/plugin/cards.ts → @cs-core/domain/cards: gone',
      'personal/plugin/cards.ts → @cs-core/domain/nowhere: no such core file',
    ]);
  }, 60_000); // It runs the TypeScript compiler, which takes far longer than usual on a busy computer.
});
