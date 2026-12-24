import { describe, expect, it } from 'vitest';
import { formatMinutes, periodActivity } from './periodActivity';
import { createStarterSheet } from './seedSheet';
import type { SheetV2 } from './types';

function sheet(): SheetV2 {
  const s = createStarterSheet('2026-12-19');
  return {
    ...s,
    quests: [{ ...s.quests[0]!, title: 'Push', completedDates: ['2026-12-14', '2026-12-16', '2026-11-01'] }],
    checkInHistory: [
      { date: '2026-12-15', measures: { clarity: 40, energy: 60, rest: 10 }, note: 'tired but clear' },
      { date: '2026-12-17', measures: { clarity: 60, connection: 80 } },
      { date: '2026-12-01', measures: { clarity: 0 } },
    ],
    workoutLog: [{ id: 'w1', day: 'push', date: '2026-12-16', startedAt: '2026-12-16T09:00:00Z', finishedAt: '2026-12-16T09:40:00Z', entries: [{ key: 'main:demo', name: 'Example lift', section: 'main', done: true }] } as unknown as NonNullable<SheetV2['workoutLog']>[number]],
    restLog: [{ kind: 'rest', startedAt: '2026-12-15T13:00:00Z', minutes: 20 }],
    story: {
      ...s.story,
      timelineEvents: [
        { id: 'e1', date: '2026-12-16', title: 'In week', category: 'work' },
        { id: 'e2', date: '2026-11-30', endDate: '2026-12-15', title: 'Spans in', category: 'work' },
        { id: 'e3', date: '2026-10-01', title: 'Outside', category: 'work' },
      ],
    },
  };
}

describe('periodActivity', () => {
  it('splits a week into objective and 4-element subjective', () => {
    const a = periodActivity(sheet(), '2026-12-14', '2026-12-20', Date.parse('2026-12-21T00:00:00Z'));
    expect(a.objective.questsCompleted).toEqual([{ title: 'Push', count: 2 }]);
    expect(a.objective.workouts).toBe(1);
    expect(a.objective.restMinutes).toBe(20);
    expect(a.objective.events.map((e) => e.id)).toEqual(['e2', 'e1']);
    expect(a.subjective.checkIns).toBe(2);
    expect(Object.fromEntries(a.subjective.elements.map((e) => [e.label, e.mean]))).toEqual({ Lead: 50, DPS: 60, Tank: null, Support: 80 });
    expect(a.subjective.notes).toEqual([{ date: '2026-12-15', note: 'tired but clear' }]);
  });

  it('formats minutes', () => {
    expect(formatMinutes(45)).toBe('45m');
    expect(formatMinutes(120)).toBe('2h');
    expect(formatMinutes(135)).toBe('2h 15m');
  });
});
