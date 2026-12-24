import { describe, expect, it } from 'vitest';
import { nextDueAfterCompletion, nextOccurrence, parseRecurrence } from './recurrence';
import {
  isCs28QuestScheduledOn,
  isShowing,
  questStreak,
  rollForwardMissedQuests,
  showFromFor,
} from './questSchedule';
import { setQuestOutcome } from './actions';
import type { Quest, SheetV2 } from './types';

const rule = (text: string, anchor: string) => {
  const parsed = parseRecurrence(text, anchor);
  if (!parsed) throw new Error(`unparsed: ${text}`);
  return parsed.rule;
};
const next = (text: string, anchor: string, from: string) => nextOccurrence(rule(text, anchor), from);

describe('CS-28 recurrence rules', () => {
  it('daily and every N days', () => {
    expect(next('every day', '2026-12-01', '2026-12-13')).toBe('2026-12-13');
    expect(next('every 5 days', '2026-12-10', '2026-12-11')).toBe('2026-12-15');
  });

  it('weekly on a day with a time', () => {
    const parsed = parseRecurrence('every Sunday at 08:00', '2026-12-13');
    expect(parsed?.dueTime).toBe('08:00');
    expect(nextOccurrence(parsed!.rule, '2026-12-14')).toBe('2026-12-20');
    expect(next('every sun', '2026-12-06', '2026-12-07')).toBe('2026-12-13');
    expect(parseRecurrence('every Tuesday at 6pm', '2026-12-01')?.dueTime).toBe('18:00');
  });

  it('every other week and weekdays', () => {
    expect(next('every other week', '2026-12-02', '2026-12-03')).toBe('2026-12-16');
    expect(next('every weekday', '2026-12-12', '2026-12-12')).toBe('2026-12-14');
  });

  it('monthly on a date, every N months, clamps short months', () => {
    expect(next('every 28th', '2026-12-28', '2027-01-01')).toBe('2027-01-28');
    expect(next('every other month', '2026-12-10', '2026-12-11')).toBe('2027-02-10');
    expect(next('every 4 months', '2027-02-17', '2027-02-18')).toBe('2027-06-17');
    expect(next('every 31st', '2027-01-31', '2027-02-01')).toBe('2027-02-28');
  });

  it('last Saturday of the month', () => {
    expect(next('every last saturday', '2026-12-26', '2026-12-27')).toBe('2027-01-30');
    expect(next('every first monday', '2026-12-07', '2026-12-08')).toBe('2027-01-04');
  });

  it('yearly', () => {
    expect(next('every year', '2027-04-28', '2027-04-29')).toBe('2028-04-28');
  });

  it('after completion counts from the done date', () => {
    const r = rule('every! 3 days', '2026-12-01');
    expect(nextDueAfterCompletion(r, '2026-12-01', '2026-12-05')).toBe('2026-12-08');
  });

  it('returns undefined for phrases it cannot map', () => {
    expect(parseRecurrence('every full moon', '2026-12-01')).toBeUndefined();
  });
});

function quest(patch: Partial<Quest>): Quest {
  return { id: 'q', kind: 'regular', title: 'Do it', priority: 2, progress: 0, xpReward: 10, completedDates: [], ...patch };
}

describe('CS-28 quest scheduling, streaks and roll-forward', () => {
  const weekly = rule('every Sunday', '2026-12-06');

  it('a completed recurring quest rolls to its next date', () => {
    const q = quest({ recurrence: weekly, nextDue: '2026-12-13' });
    const sheet = { quests: [q], xpLog: [] } as unknown as SheetV2;
    const res = setQuestOutcome(sheet, 'q', '2026-12-13', 'on_time');
    expect(res.sheet.quests[0].nextDue).toBe('2026-12-20');
    const undone = setQuestOutcome(res.sheet, 'q', '2026-12-13', 'clear');
    expect(undone.sheet.quests[0].nextDue).toBe('2026-12-13');
  });

  it('a missed recurring quest logs Didn\'t do and rolls forward', () => {
    const q = quest({ recurrence: weekly, nextDue: '2026-12-06' });
    const { sheet, rolled } = rollForwardMissedQuests({ quests: [q] } as unknown as SheetV2, '2026-12-14');
    expect(rolled).toEqual(['q']);
    expect(sheet.quests[0].completionStatus?.['2026-12-06']).toBe('missed');
    expect(sheet.quests[0].nextDue).toBe('2026-12-20');
  });

  it('one-off dated quests show from their date until done', () => {
    const q = quest({ kind: 'side', dueDate: '2026-12-20' });
    expect(isCs28QuestScheduledOn(q, '2026-12-19')).toBe(false);
    expect(isCs28QuestScheduledOn(q, '2026-12-22')).toBe(true);
    expect(isCs28QuestScheduledOn({ ...q, completedDates: ['2026-12-21'] }, '2026-12-22')).toBe(false);
  });

  it('tracked streak counts consecutive scheduled completions', () => {
    const q = quest({
      tracked: true,
      recurrence: rule('every day', '2026-12-01'),
      completedDates: ['2026-12-10', '2026-12-11', '2026-12-12'],
    });
    expect(questStreak(q, '2026-12-13')).toBe(3);
    expect(questStreak(q, '2026-12-14')).toBe(0);
  });

  it('CS-29 show-from lead time: 22:30 wind-down shows from 21:00', () => {
    const q = quest({ dueTime: '22:30' });
    expect(showFromFor(q, '2026-12-13')).toBe('2026-12-13T21:00');
    expect(isShowing(q, '2026-12-13', '2026-12-13T11:00')).toBe(false);
    expect(isShowing(q, '2026-12-13', '2026-12-13T21:00')).toBe(true);
    expect(showFromFor({ ...q, dueTime: '09:00', leadMinutes: 3 * 1440 }, '2026-12-20')).toBe('2026-12-17T09:00');
  });
});

describe('CS-28 bulk import is idempotent and undoable', () => {
  it('imports once and removes by batch', async () => {
    const { applySheetOperations } = await import('./actions');
    const base = { quests: [], xpLog: [] } as unknown as SheetV2;
    const op = { type: 'importQuests' as const, batch: 'todoist-2026-12-13', quests: [{ id: 'todoist-1', kind: 'side' as const, title: 'Weed the garden' }] };
    const once = applySheetOperations(base, [op, op], '2026-12-13').sheet;
    expect(once.quests).toHaveLength(1);
    const removed = applySheetOperations(once, [{ type: 'removeImportBatch', batch: 'todoist-2026-12-13' }], '2026-12-13').sheet;
    expect(removed.quests).toHaveLength(0);
  });
});

describe('CS-28 merging imported duplicates into existing quests', () => {
  it('keeps the target history, unions schedules and appends steps', async () => {
    const { mergeQuests } = await import('./actions');
    const sport = quest({ id: 'sport', title: 'Sport', completedDates: ['2026-12-01'] });
    const tue = quest({ id: 't', title: 'Go to Sport, Tuesday 6 to 7pm', dueTime: '18:00', tracked: true, recurrence: rule('every Tuesday', '2026-12-01') });
    const sat = quest({ id: 's', title: 'Go to Sport, Saturday', dueTime: '10:00', recurrence: rule('every Saturday', '2026-12-05'), steps: [{ id: 'x', text: 'Drill', done: true }] });
    const res = mergeQuests({ quests: [sport, tue, sat] } as unknown as SheetV2, 'sport', ['t', 's'], '2026-12-13');
    expect(res.sheet.quests.map((q) => q.id)).toEqual(['sport']);
    const merged = res.sheet.quests[0];
    expect(merged.completedDates).toEqual(['2026-12-01']);
    expect(merged.recurrence?.weekdays).toEqual([2, 6]);
    expect(merged.nextDue).toBe('2026-12-15');
    expect(merged.tracked).toBe(true);
    expect(merged.steps?.[0]).toMatchObject({ text: 'Sport, Saturday: Drill', done: false });
  });
});

describe('CS-29 Do now / Upcoming split', () => {
  it('keeps the 22:30 wind-down in Upcoming at 11:00 and moves it to Do now at 21:00', async () => {
    const { splitDoNowUpcoming } = await import('./questSchedule');
    const windDown = quest({ id: 'w', title: 'Wind down', dueTime: '22:30', recurrence: rule('every day', '2026-12-01'), nextDue: '2026-12-13' });
    const bins = quest({ id: 'b', title: 'Put the bins out', recurrence: rule('every Wednesday', '2026-12-02'), nextDue: '2026-12-16' });
    const p1 = quest({ id: 'p', kind: 'side', title: 'Order presents', priority: 1, importBatch: 'x' });
    const late = quest({ id: 'l', kind: 'side', title: 'Book dentist', dueDate: '2026-11-02', importBatch: 'x' });
    const at11 = splitDoNowUpcoming([windDown, bins, p1, late], '2026-12-13T11:00');
    expect(at11.doNow.map((i) => i.quest.id)).toEqual(['l', 'p']);
    expect(at11.upcoming.map((i) => i.quest.id)).toEqual(['w', 'b']);
    const at21 = splitDoNowUpcoming([windDown, bins, p1, late], '2026-12-13T21:00');
    expect(at21.doNow.map((i) => i.quest.id)).toEqual(['l', 'w', 'p']);
  });

  it('never puts a P1 main quest into undated Do now items', async () => {
    const { splitDoNowUpcoming } = await import('./questSchedule');
    const main = quest({ id: 'main-quest', kind: 'main', title: 'Main quest', priority: 1 });
    const p1Side = quest({ id: 'p', kind: 'side', title: 'Urgent side', priority: 1 });
    const res = splitDoNowUpcoming([main, p1Side], '2026-12-13T11:00');
    expect(res.doNow.map((i) => i.quest.id)).toEqual(['p']);
  });
});

describe('CS-29 legacy habits in the split', () => {
  it('never puts an unscheduled P1 habit like legacy Sport in Do now', async () => {
    const { splitDoNowUpcoming } = await import('./questSchedule');
    const legacySport = quest({ id: 'sport', title: 'Practice Sport', priority: 1, dueTime: '19:00' });
    const yoga = quest({ id: 'y', title: 'Yoga', daysOfWeek: [0], dueTime: '20:00' });
    const sunday = splitDoNowUpcoming([legacySport, yoga], '2026-12-13T18:31');
    expect(sunday.doNow.map((i) => i.quest.id)).toEqual(['y']);
  });
});

describe('Later rows can be ticked off', () => {
  it('ticking a dated one-off or a recurring quest in Later moves it off its date', async () => {
    const { splitDoNowUpcoming, completionDate } = await import('./questSchedule');
    const presents = quest({ id: 'p', kind: 'side', title: 'Order presents', priority: 1, dueDate: '2026-12-25', importBatch: 'x' });
    const bins = quest({ id: 'b', title: 'Put the bins out', recurrence: rule('every Wednesday', '2026-12-02'), nextDue: '2026-12-23' });
    let sheet = { quests: [presents, bins], xpLog: [] } as unknown as SheetV2;
    const now = '2026-12-16T21:00';
    const before = splitDoNowUpcoming(sheet.quests, now);
    expect(before.upcoming.map((i) => i.quest.id).sort()).toEqual(['b', 'p']);
    for (const item of before.upcoming) {
      sheet = setQuestOutcome(sheet, item.quest.id, completionDate(item.quest, '2026-12-16'), 'on_time').sheet;
    }
    const after = splitDoNowUpcoming(sheet.quests, now);
    // The one-off is gone; the weekly quest moves on to its next week.
    expect(after.upcoming.map((i) => [i.quest.id, i.dateIso])).toEqual([['b', '2026-12-30']]);
  });
});

describe('removeQuest', () => {
  it('removes a quest and its sub-quests, and a repeat changes nothing', async () => {
    const { applySheetOperations } = await import('./actions');
    const parent = quest({ id: 'a', title: 'Vague quest' });
    const child = quest({ id: 'c', title: 'Step', parentId: 'a' });
    const keep = quest({ id: 'k', title: 'Keep' });
    const sheet = { quests: [parent, child, keep], xpLog: [] } as unknown as SheetV2;
    const once = applySheetOperations(sheet, [{ type: 'removeQuest', questId: 'a' }], '2026-12-16').sheet;
    expect(once.quests.map((q) => q.id)).toEqual(['k']);
    const twice = applySheetOperations(once, [{ type: 'removeQuest', questId: 'a' }], '2026-12-16').sheet;
    expect(twice.quests.map((q) => q.id)).toEqual(['k']);
  });

  it('CS-66: puts the quest and its sub-quests in the bin, and restore brings them back once', async () => {
    const { applySheetOperations } = await import('./actions');
    const { inverseOf } = await import('./revert');
    const parent = quest({ id: 'a', title: 'Vague quest' });
    const child = quest({ id: 'c', title: 'Step', parentId: 'a' });
    const keep = quest({ id: 'k', title: 'Keep' });
    const sheet = { quests: [parent, child, keep], xpLog: [] } as unknown as SheetV2;
    const removed = applySheetOperations(sheet, [{ type: 'removeQuest', questId: 'a' }], '2026-12-16');
    expect(removed.sheet.questBin).toEqual([{ id: 'a', removedAt: '2026-12-16', quest: parent, children: [child] }]);
    expect(removed.notice).toBe('Moved "Vague quest" to the bin');
    // Undo of the removal is one revert of the quests and the bin.
    expect(inverseOf(sheet, removed.sheet)?.map((p) => p.key).sort()).toEqual(['questBin', 'quests']);

    const restored = applySheetOperations(removed.sheet, [{ type: 'restoreQuest', questId: 'a' }], '2026-12-17').sheet;
    expect(restored.quests.map((q) => q.id).sort()).toEqual(['a', 'c', 'k']);
    expect(restored.quests.find((q) => q.id === 'a')).toEqual(parent);
    expect(restored.questBin).toEqual([]);
    // A repeat restore, or one for an id never binned, changes nothing.
    const again = applySheetOperations(restored, [{ type: 'restoreQuest', questId: 'a' }], '2026-12-17').sheet;
    expect(again).toBe(restored);
  });

  it('CS-66: restore never duplicates a quest id that is live again', async () => {
    const { applySheetOperations } = await import('./actions');
    const parent = quest({ id: 'a', title: 'Vague quest' });
    const sheet = { quests: [parent], xpLog: [] } as unknown as SheetV2;
    const removed = applySheetOperations(sheet, [{ type: 'removeQuest', questId: 'a' }], '2026-12-16').sheet;
    const relive = { ...removed, quests: [quest({ id: 'a', title: 'Re-added' })] } as SheetV2;
    const restored = applySheetOperations(relive, [{ type: 'restoreQuest', questId: 'a' }], '2026-12-17').sheet;
    expect(restored.quests.map((q) => q.title)).toEqual(['Re-added']);
    expect(restored).toBe(relive);
    expect(restored.questBin?.map((b) => b.quest.title)).toEqual(['Vague quest']);
  });

  it('CS-66: an imported or synced sheet keeps its bin', async () => {
    const { parseSheetField } = await import('./importV1');
    const bin = [{ id: 'a', removedAt: '2026-12-16', quest: quest({ id: 'a', title: 'Vague quest' }), children: [] }];
    expect(parseSheetField('questBin', bin)).toEqual(bin);
  });
});

describe('completing a quest from a pop-out', () => {
  it('advances a recurring quest due later, and completes anything else today', async () => {
    const { completionDate } = await import('./questSchedule');
    const weekly = quest({ id: 'w', title: 'Weekly review', recurrence: rule('every Sunday', '2026-12-06'), nextDue: '2026-12-20' });
    const renewal = quest({ id: 'r', kind: 'side', title: 'Decide on Inkarnate', dueDate: '2027-03-01', importBatch: 'x' });
    const sheet = { quests: [weekly, renewal], xpLog: [] } as unknown as SheetV2;
    let next = setQuestOutcome(sheet, 'w', completionDate(weekly, '2026-12-17'), 'on_time').sheet;
    next = setQuestOutcome(next, 'r', completionDate(renewal, '2026-12-17'), 'on_time').sheet;
    expect(next.quests.find((q) => q.id === 'w')?.nextDue).toBe('2026-12-27');
    expect(next.quests.find((q) => q.id === 'r')?.completedDates).toEqual(['2026-12-17']);
  });
});

describe('dueTimeByWeekday', () => {
  it('overrides dueTime on matching weekdays and falls back otherwise', async () => {
    const { dueTimeForDate, splitDoNowUpcoming } = await import('./questSchedule');
    const sport = quest({
      id: 'sport',
      title: 'Practice Sport',
      dueTime: '18:00',
      dueTimeByWeekday: { 6: '09:45' },
      recurrence: { freq: 'weekly', interval: 1, anchor: '2026-12-01', weekdays: [2, 4, 6] },
      nextDue: '2026-12-19',
    });
    // Sat 2026-12-19 -> 09:45 (lead 90m -> 08:15); Tue 2026-12-22 -> 18:00 (lead 90m -> 16:30).
    expect(dueTimeForDate(sport, '2026-12-19')).toBe('09:45');
    expect(dueTimeForDate(sport, '2026-12-22')).toBe('18:00');
    expect(showFromFor(sport, '2026-12-19')).toBe('2026-12-19T08:15');
    expect(showFromFor(sport, '2026-12-22')).toBe('2026-12-22T16:30');
    const satMorning = splitDoNowUpcoming([sport], '2026-12-19T08:20');
    expect(satMorning.doNow.map((i) => i.quest.id)).toEqual(['sport']);
  });
});
