import { expect, it } from 'vitest';
import { applySheetOperations } from './actions';
import { getScheduledQuestsForDate } from './belts';
import { createBlankSheet } from './blankSheet';
import { openDates, splitDoNowUpcoming } from './questSchedule';
import type { Quest, SheetOperation, SheetV2 } from './types';

/** Moving one Wednesday of a weekly Quest from the day view: this week's stays, and the moved one is on its new day when it comes round. */
const WED = '2026-12-23';
const start: SheetV2 = {
  ...createBlankSheet(),
  quests: [{ id: 'bins', title: 'Bins', kind: 'regular', priority: 2, completedDates: [], xpReward: 10, progress: 0, nextDue: WED, recurrence: { freq: 'weekly', interval: 1, weekdays: [3], anchor: WED } } as Quest],
};
const run = (sheet: SheetV2, day: string, ...ops: SheetOperation[]) => applySheetOperations(sheet, ops, day).sheet;
const move = (sheet: SheetV2, from: string, to: string) => run(sheet, WED, { type: 'shiftQuestOccurrence', questId: 'bins', fromDateIso: from, toDateIso: to });
const open = (sheet: SheetV2, day: string) => run(sheet, day, { type: 'rollForwardQuests', todayIso: day });
const done = (sheet: SheetV2, day: string) => run(sheet, day, { type: 'setQuestDone', questId: 'bins', done: true, dateIso: day });
const now = (sheet: SheetV2, day: string) => splitDoNowUpcoming(open(sheet, day).quests, `${day}T23:00`).doNow.length === 1;
const next = (sheet: SheetV2) => sheet.quests[0].nextDue;

it.each([['later', '2026-12-31'], ['earlier', '2026-12-28']])('next week moved %s: this week stays, then it is on the new day', (_, to) => {
  const moved = move(start, '2026-12-30', to);
  expect(now(moved, WED)).toBe(true);
  expect(next(done(moved, WED))).toBe(to);
  expect(next(open(moved, '2026-12-24'))).toBe(to);
  // Once done on its new day, it does not come round again on the old one.
  expect(next(done(done(moved, WED), to))).toBe('2027-01-06');
});

it('next week skipped: this week stays, then it is the week after', () => {
  const skipped = run(start, WED, { type: 'shiftQuestOccurrence', questId: 'bins', fromDateIso: '2026-12-30', toDateIso: 'skip' });
  expect(now(skipped, WED)).toBe(true);
  expect(next(done(skipped, WED))).toBe('2027-01-06');
});

it('moved and moved back is as it was, in the day view too', () => {
  const back = move(move(start, WED, '2026-12-24'), '2026-12-24', WED);
  expect(now(back, WED)).toBe(true);
  expect(openDates(back.quests[0], WED, 7)).toEqual([WED, '2026-12-30']);
  expect([WED, '2026-12-24'].map((day) => getScheduledQuestsForDate(back.quests, day, [], 'priority').length)).toEqual([1, 0]);
});
