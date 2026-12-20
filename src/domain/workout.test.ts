import { describe, expect, it } from 'vitest';
import type { Quest } from './types';
import {
  buildWorkoutPlan,
  nextWorkoutDay,
  parseRoutineStep,
  startSession,
  trainingNudge,
  type WorkoutSession,
} from './workout';

const quest = (id: string, title: string, steps: string[], extra: Partial<Quest> = {}): Quest => ({
  id,
  kind: 'regular',
  title,
  priority: 2,
  progress: 0,
  xpReward: 0,
  completedDates: [],
  steps: steps.map((text, i) => ({ id: `${id}-${i}`, text, done: false })),
  ...extra,
});

const QUESTS: Quest[] = [
  quest('push', 'Do a strength session (push / pull)', [
    'pull workout: DB pullover 24',
    'pull workout: DB high pull 11x2',
    'pull workout: DB curl 9 (isolation)',
    'pull workout: Y raise 6kg',
    'push workout: DB chest press 24x2',
  ]),
  quest('mob', 'Do a mobility session', [
    'mobility routine: Leg swings',
    'flexibility routine: Pancake',
    'mobility routine: Leg swings',
  ]),
  quest('bjj', 'Train BJJ', [], { recurrence: { freq: 'weekly', interval: 1, anchor: '2026-12-01', weekdays: [2, 4, 6] } }),
];

describe('parseRoutineStep', () => {
  it('splits name and weight', () => {
    expect(parseRoutineStep('pull workout: DB pullover 24')).toEqual({ routine: 'pull', name: 'DB pullover', weight: '24kg' });
    expect(parseRoutineStep('pull workout: DB high pull 11x2')?.weight).toBe('11kg x2');
    expect(parseRoutineStep('pull workout: DB curl 9 (isolation)')).toEqual({ routine: 'pull', name: 'DB curl (isolation)', weight: '9kg' });
    expect(parseRoutineStep('pull workout: Y raise 6kg')?.weight).toBe('6kg');
    expect(parseRoutineStep('mobility routine: 90/90 hip rotations')).toEqual({ routine: 'mobility', name: '90/90 hip rotations', weight: undefined });
    expect(parseRoutineStep('Buy milk')).toBeNull();
  });
});

describe('buildWorkoutPlan', () => {
  it('orders warm-up, the day, cooldown and dedupes', () => {
    const plan = buildWorkoutPlan(QUESTS, 'pull', undefined);
    expect(plan.map((p) => p.section)).toEqual(['warmup', 'main', 'main', 'main', 'main', 'cooldown']);
    expect(plan.some((p) => p.name === 'DB chest press')).toBe(false);
  });
});

describe('sessions', () => {
  it('carries last weight forward and alternates days', () => {
    const first = startSession(QUESTS, undefined, [], 'pull', '2026-12-13', new Date('2026-12-13T16:00:00Z'), 's1');
    const pullover = first.entries.find((e) => e.key === 'pull:db-pullover')!;
    expect(pullover.weight).toBe('24kg');
    const done: WorkoutSession = {
      ...first,
      finishedAt: '2026-12-13T17:00:00Z',
      entries: first.entries.map((e) => (e.key === 'pull:db-pullover' ? { ...e, done: true, weight: '26kg' } : e)),
    };
    expect(nextWorkoutDay([done])).toBe('push');
    const second = startSession(QUESTS, undefined, [done], 'pull', '2026-12-17', new Date('2026-12-17T16:00:00Z'), 's2');
    expect(second.entries.find((e) => e.key === 'pull:db-pullover')!.weight).toBe('26kg');
  });
});

describe('trainingNudge', () => {
  it('says lift on a free day and BJJ on a BJJ day', () => {
    // Mon 14 Dec 2026, nothing done yet.
    const mon = trainingNudge(QUESTS, [], undefined, '2026-12-14');
    expect(mon.liftToday).toBe(true);
    expect(mon.message).toMatch(/Pull day/);
    // Tue 15 Dec is a BJJ day with free days left.
    const tue = trainingNudge(QUESTS, [], undefined, '2026-12-15');
    expect(tue.liftToday).toBe(false);
    expect(tue.message).toMatch(/BJJ today/);
  });

  it('counts the week and stops nudging at target', () => {
    const log: WorkoutSession[] = [
      { id: 'a', day: 'pull', date: '2026-12-14', startedAt: '2026-12-14T10:00:00Z', finishedAt: 'x', entries: [] },
      { id: 'b', day: 'push', date: '2026-12-16', startedAt: '2026-12-16T10:00:00Z', finishedAt: 'x', entries: [] },
    ];
    const fri = trainingNudge(QUESTS, log, undefined, '2026-12-18');
    expect(fri.liftsDone).toBe(2);
    expect(fri.liftToday).toBe(false);
  });

  it('insists when the week is running out', () => {
    // Sun 20 Dec, no lifts: one day left.
    expect(trainingNudge(QUESTS, [], undefined, '2026-12-20').liftToday).toBe(true);
  });
});

import { sanitizePendingOps } from './pendingOps';

describe('pt-review pending op', () => {
  it('keeps only plan fields with valid keys', () => {
    const [po] = sanitizePendingOps([
      {
        id: 'po_abc1234',
        queuedAt: '2026-12-13T18:00:00Z',
        op: {
          type: 'setWorkoutPlan',
          patch: { targets: { 'pull:db-row': '22kg, 3s lower', 'BAD KEY': 'x' }, reviewNote: 'Good first session back.', liftsPerWeek: 2, quests: [] },
        },
      },
    ]);
    expect(po?.op).toEqual({
      type: 'setWorkoutPlan',
      patch: { targets: { 'pull:db-row': '22kg, 3s lower' }, reviewNote: 'Good first session back.', liftsPerWeek: 2 },
    });
  });
});
