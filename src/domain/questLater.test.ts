import { describe, expect, it } from 'vitest';
import { isFrequentHabit, laterItems, splitDoNowUpcoming } from './questSchedule';
import type { Quest } from './types';

const q = (id: string, extra: Partial<Quest>): Quest =>
  ({ id, kind: 'regular', title: id, priority: 2, xpReward: 0, completedDates: [], ...extra }) as Quest;

describe('CS-97: frequent habits stay out of Later', () => {
  const daily = q('mobility', { recurrence: { freq: 'daily', interval: 1, anchor: '2026-12-01' }, nextDue: '2026-12-20' });
  const shave = q('shave', { recurrence: { freq: 'daily', interval: 5, anchor: '2026-12-01' }, nextDue: '2026-12-20' });
  const sport = q('sport', { recurrence: { freq: 'weekly', interval: 1, anchor: '2026-12-01', weekdays: [2, 4, 6] }, nextDue: '2026-12-20' });
  const legacy = q('push', { daysOfWeek: [1, 3, 5] });
  const bins = q('bins', { recurrence: { freq: 'weekly', interval: 1, anchor: '2026-12-02', weekdays: [3] }, nextDue: '2026-12-23' });
  const monthly = q('subs', { recurrence: { freq: 'monthly', interval: 1, anchor: '2026-11-28' }, nextDue: '2026-12-28' });
  const fortnightly = q('fort', { recurrence: { freq: 'daily', interval: 14, anchor: '2026-12-01' }, nextDue: '2026-12-22' });
  const oneOff = q('dentist', { kind: 'side', dueDate: '2026-12-22' });

  it('classifies by how often the quest repeats', () => {
    expect([daily, shave, sport, legacy].map(isFrequentHabit)).toEqual([true, true, true, true]);
    expect([bins, monthly, fortnightly, oneOff].map(isFrequentHabit)).toEqual([false, false, false, false]);
  });

  it('Later keeps weekly-or-rarer chores and one-offs, and drops the rest', () => {
    const { upcoming } = splitDoNowUpcoming([daily, shave, sport, bins, monthly, fortnightly, oneOff], '2026-12-19T10:00');
    expect(upcoming.map((i) => i.quest.id)).toEqual(expect.arrayContaining(['mobility', 'bins']));
    expect(laterItems(upcoming).map((i) => i.quest.id).sort()).toEqual(['bins', 'dentist', 'fort', 'subs']);
  });
});
