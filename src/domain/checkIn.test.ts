import { expect, it } from 'vitest';
import { applySheetOperations, recordCheckIn } from './actions';
import { createBlankSheet } from './blankSheet';
import { answerOf, answers } from './checkIn';
import { createStarterSheet } from './seedSheet';

const DAY = '2026-12-23';

it('a check-in keeps only what was answered, and the rest stay unanswered', () => {
  const blank = createBlankSheet();
  expect(answers(blank)).toEqual({});
  const one = applySheetOperations(blank, [{ type: 'checkIn', patch: { energy: 70 }, dateIso: DAY, only: true }], DAY).sheet;
  const two = applySheetOperations(one, [{ type: 'checkIn', patch: { clarity: 50 }, dateIso: DAY, only: true }], DAY).sheet;
  expect(two.checkInHistory).toEqual([{ date: DAY, measures: { energy: 70, clarity: 50 } }]);
  expect(answers(two)).toEqual({ energy: 70, clarity: 50 });
  expect(answerOf(two, 'health')).toBeNull();
});

it('a note alone answers nothing', () => {
  const noted = applySheetOperations(createBlankSheet(), [{ type: 'checkIn', patch: {}, note: 'Long day', dateIso: DAY, only: true }], DAY).sheet;
  expect(noted.checkInHistory).toEqual([{ date: DAY, measures: {}, note: 'Long day' }]);
  expect(answers(noted)).toEqual({});
});

it('check-ins saved before this replay exactly as they did, and keep their values when one is changed', () => {
  const sheet = createStarterSheet('2026-12-12');
  const old = recordCheckIn(sheet, { clarity: 72 }, DAY).sheet;
  expect(old.checkInHistory.at(-1)?.measures).toEqual({ ...sheet.checkIn, clarity: 72 });
  const changed = applySheetOperations(old, [{ type: 'checkIn', patch: { energy: 11 }, dateIso: DAY, only: true }], DAY).sheet;
  expect(changed.checkInHistory.at(-1)?.measures).toEqual({ ...sheet.checkIn, clarity: 72, energy: 11 });
  expect(changed.checkInHistory.slice(0, -1)).toEqual(old.checkInHistory.slice(0, -1));
});
