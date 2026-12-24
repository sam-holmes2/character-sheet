import { describe, expect, it } from 'vitest';
import {
  buildHabitCalendarWeeks,
  buildHabitHeatmap,
  groupHabitRows,
  habitCellAt,
  habitCellStyle,
  habitGroupOf,
  habitShortTitle,
  intensityTier,
  selectHabitQuests,
  summarizeHabitRows,
} from './habitHeatmap';
import type { Quest } from './types';
import type { WorkoutSession } from './workout';

function makeHabit(overrides: Partial<Quest> & { id: string; title: string }): Quest {
  return {
    kind: 'regular',
    priority: 3,
    progress: 0,
    xpReward: 20,
    completedDates: [],
    ...overrides,
  };
}

describe('habitHeatmap', () => {
  it('orders habits P1 -> P5 with most recently active first within the same priority', () => {
    const quests: Quest[] = [
      makeHabit({ id: 'p3', title: 'Mobility', priority: 3, completedDates: ['2026-12-18'] }),
      makeHabit({ id: 'p1-idle', title: 'Wind down', priority: 1, completedDates: [] }),
      makeHabit({ id: 'p1-older', title: 'Sport', priority: 1, completedDates: ['2026-12-10'] }),
      makeHabit({ id: 'p1-recent', title: 'Book', priority: 1, completedDates: ['2026-12-17'] }),
      makeHabit({ id: 'p2', title: 'Strength', priority: 2, completedDates: ['2026-12-13'] }),
      { ...makeHabit({ id: 'side', title: 'One-off', priority: 1 }), kind: 'side' },
      makeHabit({ id: 'sub', title: 'Subhabit', priority: 1, parentId: 'p1-recent' }),
    ];

    expect(selectHabitQuests(quests).map((q) => q.id)).toEqual([
      'p1-recent',
      'p1-older',
      'p1-idle',
      'p2',
      'p3',
    ]);
  });

  it('derives minimal short labels without losing full titles', () => {
    expect(habitShortTitle('Practice Sport')).toBe('Sport');
    expect(habitShortTitle('Write a short story')).toBe('Short story');
    expect(habitShortTitle('Do a yoga session')).toBe('Yoga');
    expect(habitShortTitle('Do a mobility session')).toBe('Mobility');
    expect(habitShortTitle('Practice guitar')).toBe('Guitar');
    expect(habitShortTitle('Clean the kitchen')).toBe('Kitchen');
    expect(habitShortTitle('Take a morning walk')).toBe('Morning walk');
    expect(habitShortTitle('Read a chapter')).toBe('Chapter');
  });

  it('classifies regular quests into groups and preserves P1->P5 priority inside groups', () => {
    const quests: Quest[] = [
      makeHabit({ id: 'mob', title: 'Do a mobility session', priority: 3 }),
      makeHabit({ id: 'sport', title: 'Practice Sport', priority: 1 }),
      makeHabit({ id: 'yoga', title: 'Do a yoga session', priority: 2 }),
      makeHabit({ id: 'meditate', title: 'Evening meditation', priority: 1 }),
      makeHabit({ id: 'sketch', title: 'Sketch a landscape', priority: 1 }),
      makeHabit({ id: 'chores', title: 'Clean the kitchen', priority: 1, labels: ['Home'] }),
      makeHabit({ id: 'custom', title: 'Something unique', priority: 4 }),
    ];

    expect(habitGroupOf(quests[0]!)).toBe('Move');
    expect(habitGroupOf(quests[2]!)).toBe('Recharge');
    expect(habitGroupOf(quests[4]!)).toBe('Art');
    expect(habitGroupOf(quests[5]!)).toBe('Home & Admin');
    expect(habitGroupOf(quests[6]!)).toBe('Other');

    const model = buildHabitHeatmap(quests, '2026-12-19', '30d');
    const groups = groupHabitRows(model.rows);
    expect(groups.map((g) => g.id)).toEqual(['Move', 'Recharge', 'Art', 'Home & Admin', 'Other']);
    expect(groups[0]!.rows.map((r) => `${r.priority}:${r.shortTitle}`)).toEqual(['1:Sport', '3:Mobility']);
    expect(groups[1]!.rows.map((r) => `${r.priority}:${r.shortTitle}`)).toEqual(['1:Evening meditation', '2:Yoga']);
  });

  it('splits a Quest for the whole plan into a row per workout, by its own name, backed by workoutLog', () => {
    const quests: Quest[] = [
      makeHabit({
        id: 'push',
        title: 'Do a strength session (push / pull)',
        priority: 2,
        daysOfWeek: [1, 3, 5, 6], // includes Saturday 2026-12-19
        completedDates: ['2026-12-13', '2026-12-15'],
        completionStatus: { '2026-12-15': 'late' },
      }),
    ];
    const workoutLog: WorkoutSession[] = [
      { id: 'workout-1', day: 'pull', date: '2026-12-13', startedAt: '2026-12-13T10:00:00.000Z', finishedAt: '2026-12-13T10:45:00.000Z', entries: [{ key: 'main:demo', name: 'Example lift', section: 'main', done: true }] },
      { id: 'workout-2', day: 'push', date: '2026-12-15', startedAt: '2026-12-15T10:00:00.000Z', finishedAt: '2026-12-15T10:45:00.000Z', entries: [{ key: 'main:demo', name: 'Example lift', section: 'main', done: true }] },
      { id: 'workout-3', day: 'pull', date: '2026-12-17', startedAt: '2026-12-17T10:00:00.000Z', finishedAt: '2026-12-17T10:45:00.000Z', entries: [{ key: 'main:demo', name: 'Example lift', section: 'main', done: true }] },
      { id: 'workout-open', day: 'push', date: '2026-12-19', startedAt: '2026-12-19T10:00:00.000Z', entries: [] }, // unfinished
    ];

    const model = buildHabitHeatmap(quests, '2026-12-19', '30d', workoutLog, {
      routines: { warmup: [], pull: [{ key: 'pull:row', name: 'Row' }], push: [{ key: 'push:press', name: 'Press' }], cooldown: [] },
      dayNames: { push: 'Front day' }, order: ['push', 'pull'],
    });
    expect(buildHabitHeatmap(quests, '2026-12-19', '30d', workoutLog.map((s) => ({ ...s, entries: [] }))).rows.map((r) => r.id)).toEqual(['push']);
    expect(model.rows.map((r) => [r.id, r.shortTitle, r.group])).toEqual([
      ['push:push', 'Front day', 'Move'],
      ['push:pull', 'Pull', 'Move'],
    ]);

    const pushRow = model.rows[0]!;
    const pullRow = model.rows[1]!;
    expect(pushRow.completedCount).toBe(1);
    expect(pushRow.cells.find((c) => c.dateIso === '2026-12-15')?.status).toBe('late');
    expect(pushRow.cells.find((c) => c.dateIso === '2026-12-13')?.status).toBe('unscheduled');
    // Last finished was Pull (2026-12-17), so the next workout is Push -> only Push is pending today.
    expect(pushRow.cells.find((c) => c.dateIso === '2026-12-19')?.status).toBe('pending');
    expect(pullRow.cells.find((c) => c.dateIso === '2026-12-19')?.status).toBe('unscheduled');

    expect(pullRow.completedCount).toBe(2);
    expect(pullRow.cells.find((c) => c.dateIso === '2026-12-13')?.status).toBe('done');
    expect(pullRow.cells.find((c) => c.dateIso === '2026-12-17')?.status).toBe('done');

    const summary = summarizeHabitRows([pullRow]);
    expect(summary.totalLogged).toBe(2);
  });

  it('maps outcomes onto the normalised 0..100 intensity scale (null when unscheduled/missing)', () => {
    const q = makeHabit({
      id: 'sport',
      title: 'Sport',
      priority: 1,
      daysOfWeek: [2, 4, 6], // Tue, Thu, Sat (2026-12-19 is Sat)
      completedDates: ['2026-12-15', '2026-12-17'],
      completionStatus: {
        '2026-12-15': 'on_time',
        '2026-12-17': 'late',
        '2026-12-12': 'missed',
      },
    });

    expect(habitCellAt(q, '2026-12-15', '2026-12-19')).toMatchObject({ intensity: 100, status: 'done', scheduled: true });
    expect(habitCellAt(q, '2026-12-17', '2026-12-19')).toMatchObject({ intensity: 70, status: 'late', scheduled: true });
    expect(habitCellAt(q, '2026-12-12', '2026-12-19')).toMatchObject({ intensity: 0, status: 'missed', scheduled: true });
    expect(habitCellAt(q, '2026-12-19', '2026-12-19')).toMatchObject({ intensity: null, status: 'pending', scheduled: true, isToday: true });
    expect(habitCellAt(q, '2026-12-16', '2026-12-19')).toMatchObject({ intensity: null, status: 'unscheduled', scheduled: false });
  });

  it('computes shared daily timeline ranges, averages, and intensity colour scale for graded values', () => {
    const quests: Quest[] = [
      makeHabit({
        id: 'book',
        title: 'Book',
        priority: 1,
        completedDates: ['2026-11-20', '2026-12-17'],
        completionStatus: { '2026-12-18': 'missed' },
      }),
      makeHabit({
        id: 'bins',
        title: 'Bins',
        priority: 2,
        recurrence: { freq: 'weekly', interval: 1, anchor: '2026-12-16', weekdays: [3] },
        completedDates: ['2026-12-16'],
        completionStatus: { '2026-12-16': 'late' },
      }),
    ];

    const m30 = buildHabitHeatmap(quests, '2026-12-19', '30d');
    expect(m30.dates).toHaveLength(30);
    expect(m30.dates[0]).toBe('2026-11-20');
    expect(m30.dates[29]).toBe('2026-12-19');
    expect(m30.rows.map((r) => r.id)).toEqual(['book', 'bins']);
    // book: 100 (Nov 20), 100 (Dec 17), 0 (Dec 18) -> avg 67
    expect(m30.rows[0]?.averageIntensity).toBe(67);
    // bins: 70 (Dec 16) -> avg 70
    expect(m30.rows[1]?.averageIntensity).toBe(70);
    expect(m30.totalLogged).toBe(3);
    expect(m30.totalMissed).toBe(1);

    // Graded 0..100 values map smoothly without UI changes
    expect(intensityTier(null)).toBe('empty');
    expect(intensityTier(0)).toBe('missed');
    expect(intensityTier(20)).toBe('low');
    expect(intensityTier(45)).toBe('mid');
    expect(intensityTier(75)).toBe('high');
    expect(intensityTier(100)).toBe('full');
    expect(intensityTier(70, 'late')).toBe('late');
    expect(habitCellStyle({ intensity: 50, status: 'done', scheduled: false }).background).toContain('rgba(94, 198, 126');
  });

  it('groups cells into Monday-first 7-row calendar weeks', () => {
    const q = makeHabit({ id: 'h', title: 'Habit', completedDates: ['2026-12-19'] });
    const model = buildHabitHeatmap([q], '2026-12-19', '30d');
    const weeks = buildHabitCalendarWeeks(model.rows[0]!.cells);
    // 2026-11-20 is Friday (slot 4), 2026-12-19 is Saturday (slot 5) -> 5 weeks
    expect(weeks).toHaveLength(5);
    expect(weeks[0]!.slice(0, 4)).toEqual([null, null, null, null]);
    expect(weeks[0]![4]?.dateIso).toBe('2026-11-20');
    expect(weeks[4]![5]?.dateIso).toBe('2026-12-19');
    expect(weeks[4]![6]).toBeNull();
  });
});
