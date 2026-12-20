import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { findBoundaryViolations } from './check-boundary';

function core(files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), 'cs-boundary-'));
  for (const [rel, text] of Object.entries(files)) {
    mkdirSync(join(root, rel, '..'), { recursive: true });
    writeFileSync(join(root, rel), text);
  }
  return root;
}

describe('check:boundary', () => {
  it('passes a core that only imports itself and packages', () => {
    expect(findBoundaryViolations(core({ 'src/a.ts': "import { b } from './b';\nimport React from 'react';\n" }))).toEqual([]);
  });

  it('fails on a static, dynamic or overlay-specifier import of the overlay or its data', () => {
    const root = core({
      'src/a.ts': "import x from '../" + "personal/samos-plugin/cards';\n",
      'src/b.ts': "const y = await import('../" + "local-data/my-sheet.json');\n",
      'tests/c.ts': "import { z } from '@" + "cs-core/domain/types';\n",
    });
    expect(findBoundaryViolations(root)).toEqual([
      'src/a.ts:1 imports "../personal/samos-plugin/cards"',
      'src/b.ts:1 imports "../local-data/my-sheet.json"',
      'tests/c.ts:1 imports "@cs-core/domain/types"',
    ]);
  });

  it('holds for this repository', () => {
    expect(findBoundaryViolations(join(import.meta.dirname, '..'))).toEqual([]);
  });
});
