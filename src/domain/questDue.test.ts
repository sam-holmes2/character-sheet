import { describe, expect, it } from 'vitest';
import { applySheetOperations } from './actions';
import { questDueField, questDueValue, setQuestDueOps, sortBoardItems } from './questDue';
import { openDates } from './questSchedule';
import type { Quest, SheetV2 } from './types';

const q = (over: Partial<Quest>): Quest =>
  ({ id: 'q', kind: 'side', title: 'Q', priority: 3, progress: 0, xpReward: 0, completedDates: [], ...over }) as Quest;

describe('quest due-date editing from any surface', () => {
  it('moves a one-off dueDate, a recurring nextDue, and one weekly occurrence', () => {
    const oneOff = q({ id: 'a', dueDate: '2026-12-21' });
    const recurring = q({ id: 'b', kind: 'regular', recurrence: { freq: 'weekly', interval: 1, anchor: '2026-12-23' }, nextDue: '2026-12-23' });
    const weekly = q({ id: 'c', kind: 'regular', daysOfWeek: [1, 3] });
    const habit = q({ id: 'd', kind: 'regular' });
    expect([oneOff, recurring, weekly, habit].map(questDueField)).toEqual(['dueDate', 'nextDue', 'occurrence', 'none']);

    let sheet = { quests: [oneOff, recurring, weekly, habit], xpLog: [] } as unknown as SheetV2;
    const ops = [
      ...setQuestDueOps(oneOff, '2026-12-28'),
      ...setQuestDueOps(recurring, '2026-12-24'),
      ...setQuestDueOps(weekly, '2026-12-22', '2026-12-21'),
      ...setQuestDueOps(habit, '2026-12-22'),
    ];
    expect(ops).toHaveLength(3);
    sheet = applySheetOperations(sheet, ops, '2026-12-20').sheet;
    const by = (id: string) => sheet.quests.find((x) => x.id === id)!;
    expect(by('a').dueDate).toBe('2026-12-28');
    expect(by('b').nextDue).toBe('2026-12-24');
    expect(by('c').dateOverrides).toEqual({ '2026-12-21': '2026-12-22' });
    expect(questDueValue(by('a'))).toBe('2026-12-28');
  });

  it('clears a one-off date, never a recurring one, and skips no-op edits', () => {
    expect(setQuestDueOps(q({ dueDate: '2026-12-21' }), '')).toEqual([{ type: 'updateQuest', questId: 'q', patch: { dueDate: undefined } }]);
    expect(setQuestDueOps(q({ recurrence: { freq: 'daily', interval: 1 } as Quest['recurrence'], nextDue: '2026-12-21' }), '')).toEqual([]);
    expect(setQuestDueOps(q({ dueDate: '2026-12-21' }), '2026-12-21')).toEqual([]);
  });
});

describe('board order', () => {
  const items = [
    { quest: q({ id: 'late-p1', priority: 1 }), dateIso: '2026-12-25' },
    { quest: q({ id: 'soon-p3', priority: 3 }), dateIso: '2026-12-20' },
    { quest: q({ id: 'undated-p1', priority: 1 }) },
  ];
  it('Priority puts P1 first, soonest due within a rank, undated last', () => {
    expect(sortBoardItems(items, 'priority').map((i) => i.quest.id)).toEqual(['late-p1', 'undated-p1', 'soon-p3']);
  });
  it('Day Order keeps the soonest due first', () => {
    expect(sortBoardItems(items, 'dayOrder').map((i) => i.quest.id)).toEqual(['soon-p3', 'late-p1', 'undated-p1']);
  });
});

it('a new date for a repeat moves that one time, and the days between stay', () => {
  const gym = q({ id: 'g', kind: 'regular', nextDue: '2026-12-23', recurrence: { freq: 'weekly', interval: 1, weekdays: [1, 3, 5], anchor: '2026-12-23' } });
  const pick = (from: Quest, to: string) => applySheetOperations({ quests: [from], xpLog: [] } as unknown as SheetV2, setQuestDueOps(from, to), '2026-12-23').sheet.quests[0]!;
  const moved = pick(gym, '2026-12-26');
  expect(openDates(moved, '2026-12-23', 5)).toEqual(['2026-12-25', '2026-12-26', '2026-12-28']);
  expect(questDueValue(moved)).toBe('2026-12-25');
});
