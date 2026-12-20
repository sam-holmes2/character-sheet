import { describe, expect, it } from 'vitest';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { canariesFrom, checkDist, parseAllowlist, storySourceValues } from './check-egress-dist';

describe('dist egress gate', () => {
  const canaries = canariesFrom(
    [{ name: 'Alex', quests: [{ title: 'Private quest title canary' }], at: '2026-12-13T09:00:00.000Z' }],
    'const defaultTitle = "Keeper of Steady Lanterns";',
  );

  it('picks distinctive local strings, not timestamps or short values', () => {
    expect(canaries).toEqual(['Private quest title canary']);
  });

  it('skips allowlisted strings from push-allow.txt comments and blanks', () => {
    const allow = parseAllowlist('\n# Comment line\n  Act on what you know  \n\n');
    expect(allow).toEqual(['Act on what you know']);
    const filtered = canariesFrom(
      [{ title: 'Act on what you know' }, { title: 'Private quest title canary' }],
      '',
      allow,
    );
    expect(filtered).toEqual(['Private quest title canary']);
  });

  it('passes a clean static build', () => {
    expect(
      checkDist(
        [
          { rel: '_headers', text: '/*\n  X-Content-Type-Options: nosniff\n' },
          { rel: 'index.html', text: '<html></html>' },
          { rel: 'assets/index-abc.js', text: 'x' },
          { rel: 'assets/painted/castle.webp' },
        ],
        canaries,
        ['/Users/someone'],
      ),
    ).toEqual([]);
  });

  it('blocks local data, local paths and non-allowlisted files', () => {
    const v = checkDist(
      [
        { rel: 'assets/index.js', text: 'q="Private quest title canary"; p="/Users/someone/x"' },
        { rel: 'my-sheet.json', text: '{}' },
        { rel: 'assets/index.js.map' },
      ],
      canaries,
      ['/Users/someone'],
    );
    expect(v).toHaveLength(4);
  });
});

describe('story sources egress (CS-34)', () => {
  it('turns TELOS, observations and period accounts into canaries', () => {
    const root = mkdtempSync(join(tmpdir(), 'cs-egress-story-'));
    mkdirSync(join(root, 'AISB/state'), { recursive: true });
    writeFileSync(join(root, 'TELOS.md'), '# TELOS\n\nA private north star sentence canary\n');
    writeFileSync(join(root, 'AISB/OBSERVATIONS.md'), '## Dated\nA private observation sentence canary\n');
    writeFileSync(
      join(root, 'AISB/state/review-state.json'),
      JSON.stringify({ reviewPipeline: { periods: { '2026-W43': { account: { paragraphs: [{ text: 'A private period paragraph canary' }], sources: [{ excerpt: 'A private bottle quote canary' }] } } } } }),
    );
    const canaries = canariesFrom([storySourceValues(root)], '');
    expect(canaries).toEqual(
      expect.arrayContaining(['A private north star sentence canary', 'A private observation sentence canary', 'A private period paragraph canary', 'A private bottle quote canary']),
    );
    const v = checkDist([{ rel: 'assets/index.js', text: 'x="A private bottle quote canary"' }], canaries, []);
    expect(v.join(' ')).toContain('assets/index.js');
  });
});
