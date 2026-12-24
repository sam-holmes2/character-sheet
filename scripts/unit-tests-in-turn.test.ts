import { expect, it } from 'vitest';
import { isBigRun } from './unit-tests-in-turn.ts';

it('lets a few named files run at once, and makes whole folders and full runs take turns', () => {
  expect(isBigRun(['src/domain/quests.test.ts', 'scripts/check.test.ts:12'])).toBe(false);
  expect(isBigRun([])).toBe(true);
  expect(isBigRun(['src/ui'])).toBe(true);
  expect(isBigRun(Array(6).fill('a.test.ts'))).toBe(true);
});
