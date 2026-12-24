import { describe, expect, it } from 'vitest';
import { applySheetOperations, setQuestOutcome } from './actions';
import { computeLevelState, getXpSegments } from './belts';
import { createBlankSheet } from './blankSheet';
import { habitStreak, isHabitScheduledOn } from './habitHeatmap';
import { isQuestDone, questStreak, splitDoNowUpcoming, timesByDay, uncompletionDate } from './questSchedule';
import { applyRevert, inverseOf } from './revert';
import type { Quest, SheetV2 } from './types';

const DAY = '2026-12-23'; // a Wednesday
const q = (over: Partial<Quest>): Quest => ({ id: 'q', title: 'Q', kind: 'regular', priority: 2, completedDates: [], xpReward: 40, progress: 0, ...over }) as Quest;
const daily = (over: Partial<Quest> = {}) => q({ recurrence: { freq: 'daily', interval: 1, anchor: '2026-12-01' }, nextDue: DAY, ...over } as Partial<Quest>);
const sheetOf = (...quests: Quest[]): SheetV2 => ({ ...createBlankSheet(DAY), quests });
const after = (quest: Quest, date: string, outcome: 'on_time' | 'clear') => setQuestOutcome(sheetOf(quest), 'q', date, outcome, DAY).sheet.quests[0]!;

describe('a repeating Quest ticked in the Quests window', () => {
  it('shows as done, and ticking it again takes back today', () => {
    const done = after(daily(), DAY, 'on_time');
    expect(isQuestDone(done, DAY)).toBe(true);
    expect(uncompletionDate(done, DAY)).toBe(DAY);
    expect(after(done, uncompletionDate(done, DAY), 'clear')).toMatchObject({ completedDates: [], nextDue: DAY });
    expect(isQuestDone(done, '2026-12-24')).toBe(false);
  });
  it('done ahead of its day shows as done until that day, and can be taken back', () => {
    const early = after(q({ recurrence: { freq: 'weekly', interval: 1, weekdays: [5], anchor: '2026-12-04' }, nextDue: '2026-12-25' } as Partial<Quest>), '2026-12-25', 'on_time');
    expect(isQuestDone(early, DAY)).toBe(true);
    expect(uncompletionDate(early, DAY)).toBe('2026-12-25');
  });
});

describe('clearing a day', () => {
  it('an old day leaves today done and nothing overdue', () => {
    const quest = daily({ completedDates: ['2026-12-13', '2026-12-22', DAY], nextDue: '2026-12-24' });
    expect(after(quest, '2026-12-13', 'clear')).toMatchObject({ nextDue: '2026-12-24', completedDates: ['2026-12-22', DAY] });
  });
  it('today opens it again, even with tomorrow already done', () => {
    expect(after(daily({ completedDates: [DAY, '2026-12-24'], nextDue: '2026-12-25' }), DAY, 'clear').nextDue).toBe(DAY);
  });
});

describe('streaks', () => {
  const every3 = (completedDates: string[], over: Partial<Quest> = {}) => q({ recurrence: { freq: 'daily', interval: 3, anchor: '2026-11-01', afterCompletion: true }, completedDates, ...over } as Partial<Quest>);
  it('one that repeats after it is done starts again after a long gap', () => {
    expect(questStreak(every3(['2026-11-20', '2026-12-20', DAY], { nextDue: '2026-12-26' }), DAY)).toBe(2);
    expect(questStreak(every3(['2026-11-20', '2026-11-23'], { nextDue: DAY }), DAY)).toBe(0);
  });
  const mwf = (over: Partial<Quest>) => q({ daysOfWeek: [1, 3, 5], ...over });
  it('a skipped or moved day does not break one', () => {
    // Fri 18 done, Mon 21 skipped, Wed 23 done.
    expect(habitStreak(mwf({ completedDates: ['2026-12-18', DAY], dateOverrides: { '2026-12-21': 'skip' } }), DAY)).toBe(2);
    // Mon 21 moved to Tue 22 and done there.
    expect(habitStreak(mwf({ completedDates: ['2026-12-18', '2026-12-22', DAY], dateOverrides: { '2026-12-21': '2026-12-22' } }), DAY)).toBe(3);
    expect(questStreak(daily({ completedDates: ['2026-12-21', DAY], dateOverrides: { '2026-12-22': 'skip' }, nextDue: '2026-12-24' }), DAY)).toBeGreaterThanOrEqual(2);
    // Missed is still missed.
    expect(habitStreak(mwf({ completedDates: ['2026-12-18', DAY] }), DAY)).toBe(1);
  });
  it('a moved day counts where it went, not where it was', () => {
    const moved = q({ daysOfWeek: [1], completedDates: ['2026-12-22'], dateOverrides: { '2026-12-21': '2026-12-22' } });
    expect(['2026-12-21', '2026-12-22'].map((d) => isHabitScheduledOn(moved, d))).toEqual([false, true]);
  });
});

it('a one-off top priority Quest done yesterday is not back in Now today', () => {
  const done = q({ kind: 'side', priority: 1, completedDates: ['2026-12-22'] });
  expect(splitDoNowUpcoming([done], `${DAY}T10:00`).doNow).toEqual([]);
});

describe('XP', () => {
  it('Undo takes back only its own, not what was earned since', () => {
    const before = sheetOf(daily(), daily({ id: 'other', xpReward: 25 }));
    const mine = applySheetOperations(before, [{ type: 'setQuestOutcome', questId: 'q', outcome: 'on_time' }], DAY).sheet;
    const since = applySheetOperations(mine, [{ type: 'setQuestOutcome', questId: 'other', outcome: 'on_time' }], DAY).sheet;
    const undone = applyRevert(since, inverseOf(before, mine)!);
    expect(undone.xpLog.map((e) => e.amount)).toEqual([25]);
    expect(undone.xpTotal).toBe(25);
    expect(undone).toMatchObject({ level: 1, xpToNext: computeLevelState(25).xpToNext });
    // With nothing in between, it is exactly as it was.
    expect(applyRevert(mine, inverseOf(before, mine)!)).toMatchObject({ xpTotal: before.xpTotal, level: before.level, xpToNext: before.xpToNext });
  });
  it('a new sheet’s first level is as long before the first XP as after it', () => {
    const { xpToNext, xpTotal, xpLog } = createBlankSheet(DAY);
    expect(xpToNext).toBe(computeLevelState(0).xpToNext);
    expect(getXpSegments(xpLog, xpTotal, xpToNext, DAY)).toBeTruthy();
  });
});

describe('times that differ by day', () => {
  it('are all said, with the usual time last', () => {
    expect(timesByDay({ dueTime: '09:00', dueTimeByWeekday: { 5: '18:00', 1: '07:00' } })).toBe('Mon 07:00, Fri 18:00, other days 09:00');
    expect(timesByDay({ dueTimeByWeekday: { 0: '10:00' } })).toBe('Sun 10:00');
  });
});
