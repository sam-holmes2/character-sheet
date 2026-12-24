import { expect, it } from 'vitest';
import { applySheetOperations } from './actions';
import { createBlankSheet } from './blankSheet';
import { splitDoNowUpcoming } from './questSchedule';
import type { Quest, SheetOperation, SheetV2 } from './types';

/** "+1d" and unticking, for the kinds of Quest that used to land on the wrong day. */
const TODAY = '2026-12-24'; // a Thursday
const TOMORROW = '2026-12-25';
const TUESDAY = '2026-12-22';
const sheetWith = (over: Partial<Quest>): SheetV2 => ({
  ...createBlankSheet(),
  quests: [{ id: 'q', title: 'Laundry', kind: 'regular', priority: 1, completedDates: [], xpReward: 10, progress: 0, ...over } as Quest],
});
const run = (sheet: SheetV2, op: SheetOperation): SheetV2 => applySheetOperations(sheet, [op], TODAY).sheet;
const inNow = (sheet: SheetV2) => splitDoNowUpcoming(sheet.quests, `${TODAY}T23:10`).doNow.map((r) => r.dateIso);

it.each<[string, Partial<Quest>]>([
  ['due today', { dueDate: TODAY }],
  ['due earlier', { dueDate: TUESDAY }],
  ['with weekdays as well as a date', { dueDate: TODAY, daysOfWeek: [4] }],
])('+1d takes a Regular Quest that has a date out of Now: %s', (_, over) => {
  const moved = run(sheetWith(over), { type: 'shiftQuestOccurrence', questId: 'q', fromDateIso: TODAY, toDateIso: TOMORROW });
  expect(inNow(moved)).toEqual([]);
  expect(moved.quests[0].dueDate).toBe(TOMORROW);
});

const tuesdays = { freq: 'weekly', interval: 1, weekdays: [2], anchor: TUESDAY, text: 'every Tuesday' } as Quest['recurrence'];
const tick = (sheet: SheetV2, outcome: 'late' | 'on_time' | 'clear', dateIso = TODAY) => run(sheet, { type: 'setQuestOutcome', questId: 'q', dateIso, outcome });

it('a late weekly Quest ticked and unticked goes back to its old day, and forgets it', () => {
  const start = sheetWith({ recurrence: tuesdays, nextDue: TUESDAY });
  const ticked = tick(start, 'late');
  expect(ticked.quests[0].nextDue).toBe('2026-12-29');
  const back = tick(ticked, 'clear');
  expect(back.quests[0].nextDue).toBe(TUESDAY);
  expect(back.quests[0]).not.toHaveProperty('lateTick');
});

it('changing Late to On time still remembers the old day', () => {
  const late = tick(sheetWith({ recurrence: tuesdays, nextDue: TUESDAY }), 'late');
  expect(tick(tick(late, 'on_time'), 'clear').quests[0].nextDue).toBe(TUESDAY);
});

it('moving another weekday of a Quest that also has a date leaves its date and skipped days alone', () => {
  const start = sheetWith({ dueDate: TODAY, daysOfWeek: [4, 5, 6], dateOverrides: { '2026-12-31': 'skip' } });
  const op = (fromDateIso: string, toDateIso: string): SheetOperation => ({ type: 'shiftQuestOccurrence', questId: 'q', fromDateIso, toDateIso });
  const friday = run(start, op(TOMORROW, '2026-12-26'));
  expect(friday.quests[0]).toMatchObject({ dueDate: TODAY, dateOverrides: { '2026-12-31': 'skip', [TOMORROW]: '2026-12-26' } });
  expect(inNow(friday)).toEqual([TODAY]);
  expect(run(start, op(TODAY, TOMORROW)).quests[0]).toMatchObject({ dueDate: TOMORROW, dateOverrides: { '2026-12-31': 'skip' } });
});

it('one ticked on its own day goes back to that day', () => {
  const back = tick(tick(sheetWith({ recurrence: tuesdays, nextDue: TODAY }), 'late'), 'clear');
  expect(back.quests[0].nextDue).toBe(TODAY);
});
