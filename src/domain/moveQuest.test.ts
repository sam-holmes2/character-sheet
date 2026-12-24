import { describe, expect, it } from 'vitest';
import { applySheetOperations } from './actions';
import { createBlankSheet } from './blankSheet';
import { openDates, questsElsewhere, splitDoNowUpcoming } from './questSchedule';
import type { Quest, SheetV2 } from './types';

/**
 * "Move to tomorrow" and "Skip this time" in a Quest's details, and "+1d" on its row, all make the same change.
 * Each check makes it, then looks at which list the Quest is in, as the person would. Moving one by typing to Chat is
 * not covered here.
 */
const TODAY = '2026-12-23'; // a Wednesday
const TOMORROW = '2026-12-24';

const quest = (over: Partial<Quest>): Quest =>
  ({ id: 'laundry', title: 'Laundry', kind: 'side', priority: 2, completedDates: [], xpReward: 10, progress: 0, ...over }) as Quest;
const sheetWith = (over: Partial<Quest>): SheetV2 => ({ ...createBlankSheet(), quests: [quest(over)] });
const move = (sheet: SheetV2, to: string, from = TODAY): SheetV2 =>
  applySheetOperations(sheet, [{ type: 'shiftQuestOccurrence', questId: 'laundry', fromDateIso: from, toDateIso: to }], TODAY).sheet;
/** Opens the app late that day, which first rolls missed repeats on, and says where the Quest is and for which day. */
const at = (sheet: SheetV2, day: string): string => {
  const { quests } = applySheetOperations(sheet, [{ type: 'rollForwardQuests', todayIso: day }], day).sheet;
  const { doNow, upcoming } = splitDoNowUpcoming(quests, `${day}T23:00`);
  const other = questsElsewhere(quests, new Set(), day).others[0];
  return doNow.length ? 'now' : upcoming.length ? `later ${upcoming[0].dateIso}` : other?.dateIso ? `later ${other.dateIso}` : 'nowhere with a day';
};

const weekly = { kind: 'regular', recurrence: { freq: 'weekly', interval: 1, weekdays: [3], anchor: TODAY, text: 'every Wednesday' }, nextDue: TODAY } as Partial<Quest>;
const daily = { kind: 'regular', recurrence: { freq: 'daily', interval: 1, anchor: TODAY, text: 'every day' }, nextDue: TODAY } as Partial<Quest>;
const wednesdays = { kind: 'regular', daysOfWeek: [3] } as Partial<Quest>;

describe('moving a Quest to tomorrow', () => {
  it.each<[string, Partial<Quest>]>([
    ['due today', { dueDate: TODAY }],
    ['due today at a time', { dueDate: TODAY, dueTime: '09:00' }],
    ['three days late', { dueDate: '2026-12-20' }],
    ['important, with no day', { priority: 1 }],
    ['every Wednesday', weekly],
    ['Wednesdays, set by weekday', wednesdays],
  ])('%s: leaves Now, and is back tomorrow', (_, over) => {
    const before = sheetWith(over);
    expect(at(before, TODAY)).toBe('now');
    const after = move(before, TOMORROW);
    expect(at(after, TODAY)).toBe(`later ${TOMORROW}`);
    expect(at(after, TOMORROW)).toBe('now');
    // Reminders go by these days, so it is there once.
    expect(openDates(after.quests[0], TODAY, 5)).toEqual([TOMORROW]);
  });

  it('moves a Quest that was already moved once', () => {
    const twice = move(move(sheetWith({ dueDate: TODAY }), TOMORROW), '2026-12-26', TOMORROW);
    expect(at(twice, TOMORROW)).toBe('later 2026-12-26');
    expect(at(twice, '2026-12-26')).toBe('now');
    expect(openDates(twice.quests[0], TODAY, 5)).toEqual(['2026-12-26']);
  });

  it('keeps the time and says nothing is done', () => {
    const after = move(sheetWith({ dueDate: TODAY, dueTime: '09:00' }), TOMORROW).quests[0];
    expect(after.dueTime).toBe('09:00');
    expect(after.completedDates).toEqual([]);
  });

  it('moves one Wednesday only: once done, it is Wednesdays again', () => {
    const moved = move(sheetWith(weekly), TOMORROW);
    const done = applySheetOperations(moved, [{ type: 'setQuestDone', questId: 'laundry', done: true, dateIso: TOMORROW }], TOMORROW).sheet;
    expect(at(done, TOMORROW)).toBe('later 2026-12-30');
  });

  it('a moved Wednesday that is missed rolls on to the next one, like any missed repeat', () => {
    expect(at(move(sheetWith(weekly), TOMORROW), '2026-12-25')).toBe('later 2026-12-30');
  });
});

describe('skipping this time', () => {
  it.each<[string, Partial<Quest>, string]>([
    ['every Wednesday', weekly, '2026-12-30'],
    ['every day', daily, TOMORROW],
    ['Wednesdays, set by weekday', wednesdays, '2026-12-30'],
  ])('%s: leaves Now, and comes back next time', (_, over, next) => {
    const after = move(sheetWith(over), 'skip');
    expect(at(after, TODAY)).toBe(`later ${next}`);
    expect(at(after, next)).toBe('now');
    expect(after.quests).toHaveLength(1);
  });
});

describe('what already works stays the same', () => {
  it('a Quest nobody moved stays where it is', () => {
    expect(at(sheetWith({ dueDate: TODAY }), TODAY)).toBe('now');
    expect(at(sheetWith({ dueDate: '2026-12-25' }), TODAY)).toBe('later 2026-12-25');
    expect(at(sheetWith(weekly), TODAY)).toBe('now');
  });
});
