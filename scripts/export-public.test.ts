import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { exportPublic } from './export-public';

function createFixtureRepo(): {
  root: string;
  outDir: string;
  localDataDir: string;
  birthdaysPath: string;
  privateConfigPath: string;
} {
  const base = mkdtempSync(join(tmpdir(), 'cs-export-test-'));
  const root = join(base, 'repo');
  const outDir = join(base, 'out');
  const localDataDir = join(base, 'local-data');
  const birthdaysPath = join(base, 'tracked-birthdays.json');
  const privateConfigPath = join(base, 'private-config.json');

  mkdirSync(join(root, 'src'), { recursive: true });
  mkdirSync(join(root, 'scripts'), { recursive: true });
  mkdirSync(join(root, 'personal', 'secret'), { recursive: true });
  mkdirSync(localDataDir, { recursive: true });

  writeFileSync(join(root, 'README.md'), '# Clean Repo\n');
  writeFileSync(join(root, 'LICENSE'), 'MIT License\n');
  writeFileSync(join(root, 'package.json'), JSON.stringify({ name: 'demo', version: '1.0.0' }));
  writeFileSync(join(root, 'src', 'app.ts'), "export const greeting = 'hello world';\n");
  writeFileSync(join(root, 'scripts', 'story-import.ts'), '// dirty file with AcmeCore\n');
  writeFileSync(join(root, 'personal', 'secret', 'notes.txt'), 'never exported');

  writeFileSync(
    join(localDataDir, 'my-sheet.json'),
    JSON.stringify({ name: 'Zora', allies: [{ name: 'Nimblefox' }], title: 'Private Canary Phrase Here' }),
  );
  writeFileSync(birthdaysPath, JSON.stringify({ names: ['Milo Vance'] }));
  writeFileSync(
    privateConfigPath,
    JSON.stringify({ ownerName: 'Zora', workEmailDomain: 'acme-' + 'internal.example', workLaneTerms: ['AcmeCore'] }),
  );

  return { root, outDir, localDataDir, birthdaysPath, privateConfigPath };
}

describe('CS-130 public export gate', () => {
  it('stages a single orphan commit excluding personal/ and dirty story files', () => {
    const fx = createFixtureRepo();
    try {
      const res = exportPublic({
        skipHealthAdvice: true,
        rootDir: fx.root,
        outDir: fx.outDir,
        localDataDir: fx.localDataDir,
        trackedBirthdaysPath: fx.birthdaysPath,
        privateConfigPath: fx.privateConfigPath,
        skipTrufflehog: true,
        skipBuildCheck: true,
        // CI runners have no git identity; the test pins a noreply author.
        author: { name: 'Test Author', email: '1+test-author@users.noreply.github.com' },
      });

      expect(existsSync(join(res.repoDir, 'src', 'app.ts'))).toBe(true);
      expect(existsSync(join(res.repoDir, 'personal'))).toBe(false);
      expect(existsSync(join(res.repoDir, 'scripts', 'story-import.ts'))).toBe(false);
      const revCount = execFileSync('git', ['rev-list', '--count', 'HEAD'], { cwd: res.repoDir, encoding: 'utf8' }).trim();
      expect(revCount).toBe('1');
      const report = readFileSync(res.reportPath, 'utf8');
      expect(report).toContain('Public Export Scan Report');
      expect(report).toContain('| `src/` | 1 |');
      expect(report).not.toContain('src/app.ts');
    } finally {
      rmSync(join(fx.root, '..'), { recursive: true, force: true });
    }
  });

  it('refuses export when a short private name is seeded into source', () => {
    const fx = createFixtureRepo();
    try {
      writeFileSync(join(fx.root, 'src', 'leak.ts'), "export const pet = 'Nimblefox';\n");
      expect(() =>
        exportPublic({
        skipHealthAdvice: true,
          rootDir: fx.root,
          outDir: fx.outDir,
          localDataDir: fx.localDataDir,
          trackedBirthdaysPath: fx.birthdaysPath,
          privateConfigPath: fx.privateConfigPath,
          skipTrufflehog: true,
          skipBuildCheck: true,
        }),
      ).toThrow(/private-name:Nimblefox/);
    } finally {
      rmSync(join(fx.root, '..'), { recursive: true, force: true });
    }
  });

  it('refuses export when the work domain or legacy preview domain is seeded into source', () => {
    const fx1 = createFixtureRepo();
    const fx2 = createFixtureRepo();
    try {
      writeFileSync(join(fx1.root, 'src', 'leak.ts'), `export const email = 'a@acme-' + 'internal.example';\n`);
      // Write literal domain without concatenation into the fixture file
      writeFileSync(join(fx1.root, 'src', 'leak.ts'), `export const email = 'a@${'acme-' + 'internal.example'}';\n`);
      expect(() =>
        exportPublic({
        skipHealthAdvice: true,
          rootDir: fx1.root,
          outDir: fx1.outDir,
          localDataDir: fx1.localDataDir,
          trackedBirthdaysPath: fx1.birthdaysPath,
          privateConfigPath: fx1.privateConfigPath,
          skipTrufflehog: true,
          skipBuildCheck: true,
        }),
      ).toThrow(/work-term/);

      writeFileSync(join(fx2.root, 'src', 'leak.ts'), `export const url = 'https://demo.sub.${'chat' + 'gpt.site'}/';\n`);
      expect(() =>
        exportPublic({
        skipHealthAdvice: true,
          rootDir: fx2.root,
          outDir: fx2.outDir,
          localDataDir: fx2.localDataDir,
          trackedBirthdaysPath: fx2.birthdaysPath,
          privateConfigPath: fx2.privateConfigPath,
          skipTrufflehog: true,
          skipBuildCheck: true,
        }),
      ).toThrow(/legacy-preview-domain/);
    } finally {
      rmSync(join(fx1.root, '..'), { recursive: true, force: true });
      rmSync(join(fx2.root, '..'), { recursive: true, force: true });
    }
  });

  it('refuses export when a local-data canary is seeded into source', () => {
    const fx = createFixtureRepo();
    try {
      writeFileSync(join(fx.root, 'src', 'leak.ts'), "export const x = 'Private Canary Phrase Here';\n");
      expect(() =>
        exportPublic({
        skipHealthAdvice: true,
          rootDir: fx.root,
          outDir: fx.outDir,
          localDataDir: fx.localDataDir,
          trackedBirthdaysPath: fx.birthdaysPath,
          privateConfigPath: fx.privateConfigPath,
          skipTrufflehog: true,
          skipBuildCheck: true,
        }),
      ).toThrow(/local-data-canary/);
    } finally {
      rmSync(join(fx.root, '..'), { recursive: true, force: true });
    }
  });
});

describe('export report and authorship', () => {
  it('summarises the tree by folder instead of listing every file', async () => {
    const { summariseTree } = await import('./export-public.ts');
    const rows = summariseTree(['README.md', 'src/a.ts', 'src/ui/b.tsx', 'src/ui/c.tsx', 'public/assets/x.webp'], () => 1024);
    expect(rows).toEqual([
      '| `public/assets/` | 1 | 1 KiB |',
      '| `README.md` | 1 | 1 KiB |',
      '| `src/` | 1 | 1 KiB |',
      '| `src/ui/` | 2 | 2 KiB |',
    ]);
  });

  it('commits only under a GitHub noreply identity', async () => {
    const { publicAuthor } = await import('./export-public.ts');
    expect(publicAuthor('A Person', '123+someone@users.noreply.github.com')).toEqual({ name: 'A Person', email: '123+someone@users.noreply.github.com' });
    for (const email of ['person@example.com', 'me@work.example', 'noreply@example.com', '']) {
      expect(() => publicAuthor('A Person', email)).toThrow(/noreply/);
    }
  });
});

describe('local-data canaries', () => {
  it('ignore schema identifiers but keep the owner text beside them', async () => {
    const { collectLocalDataCanaries } = await import('./export-public.ts');
    const dir = mkdtempSync(join(tmpdir(), 'cs-canary-'));
    try {
      writeFileSync(
        join(dir, 'replays.json'),
        JSON.stringify([{ ops: [{ type: 'updateEnemyInfo', ally: { artKey: 'DogPaleGolden', name: 'Someone Private Name', description: 'a private note about my week' } }] }]),
      );
      const c = collectLocalDataCanaries(dir);
      expect(c).not.toContain('updateEnemyInfo');
      expect(c).not.toContain('DogPaleGolden');
      expect(c).toContain('Someone Private Name');
      expect(c).toContain('a private note about my week');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
