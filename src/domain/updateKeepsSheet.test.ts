import { expect, it } from 'vitest';
import { sheetProblem } from '../adapters/deviceBackup';
import { build13Sheet } from './build13Sheet.fixture';
import { normalizeV2 } from './importV1';

it('a sheet saved by build 13 opens with nothing missing or changed', () => {
  expect(sheetProblem(build13Sheet)).toBeNull();
  // Fields a newer build adds are fine. Losing or rewriting one is not: write a migration instead.
  expect(normalizeV2(build13Sheet)).toMatchObject(build13Sheet);
});
