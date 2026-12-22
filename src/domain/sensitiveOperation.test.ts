import { expect, it } from 'vitest';
import { describeSheetOperation } from '../adapters/ai';
import { createDemoSheet } from './demoSheet';
import { applyRecord, isSyncOp, makeRecord } from './opLog';
import type { SheetV2 } from './types';

const day = '2026-12-21';
const collections = { quest: 'quests', skill: 'skills', enemy: 'enemies' } as const;

it.each(['quest', 'skill', 'enemy'] as const)('marks and clears one %s across a stored sync record', (targetKind) => {
  const original = createDemoSheet(day);
  const key = collections[targetKind];
  const item = original[key][0];
  expect(item.sensitive).toBeUndefined();
  const op = { type: 'toggleSensitive', targetKind, id: item.id } as const;
  expect(isSyncOp(op)).toBe(true);
  expect(describeSheetOperation(op, original)).toContain('Toggle sensitive');
  const apply = (sheet: SheetV2, seq: number) => {
    const record = makeRecord('demo', seq, op, sheet, day + 'T12:00:00Z', day);
    return applyRecord(sheet, JSON.parse(JSON.stringify(record)));
  };
  const marked = apply(original, 1);
  expect(marked.undoSnapshot).toEqual(original);
  expect(marked.xpGained).toBe(0);
  expect(marked.sheet[key]).toEqual([{ ...item, sensitive: true }, ...original[key].slice(1)]);
  for (const other of Object.values(collections)) {
    if (other !== key) expect(marked.sheet[other]).toEqual(original[other]);
  }
  const reopened = JSON.parse(JSON.stringify(marked.sheet));
  const cleared = apply(reopened, 2);
  expect(cleared.undoSnapshot).toEqual(reopened);
  expect(cleared.sheet[key][0]).not.toHaveProperty('sensitive');
  expect(cleared.sheet[key]).toEqual(original[key]);
});
