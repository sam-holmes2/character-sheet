import { expect, it } from 'vitest';
import { applySheetOperations } from './actions';
import { createBlankSheet } from './blankSheet';
import { laterItems, splitDoNowUpcoming } from './questSchedule';
import type { Quest, SheetV2 } from './types';

/** Often-repeated Quests stay out of Later. One they moved by hand is news, so it is there, on its new day. */
const TODAY = '2026-12-23';
const sheet: SheetV2 = { ...createBlankSheet(), quests: [{ id: 'gym', title: 'Gym', kind: 'regular', priority: 2, completedDates: [], xpReward: 10, progress: 0, nextDue: TODAY, recurrence: { freq: 'weekly', interval: 1, weekdays: [1, 3, 5], anchor: TODAY } } as Quest] };
const later = (s: SheetV2) => laterItems(splitDoNowUpcoming(s.quests, `${TODAY}T09:00`).upcoming).map((i) => i.dateIso);
const shift = (toDateIso: string) => applySheetOperations(sheet, [{ type: 'shiftQuestOccurrence', questId: 'gym', fromDateIso: TODAY, toDateIso }], TODAY).sheet;

it('moved to tomorrow, it shows in Later', () => {
  expect(later(shift('2026-12-24'))).toEqual(['2026-12-24']);
});

it('skipped, its usual next day stays out', () => {
  expect(later(shift('skip'))).toEqual([]);
});
