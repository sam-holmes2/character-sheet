import { describe, expect, it } from 'vitest';
import type { Quest } from './types';
import {
  buildWorkoutPlan,
  lastLogged,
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
    'pull workout: Cable lift 15',
    'pull workout: Band pull 17x2',
    'pull workout: DB curl 9 (isolation)',
    'pull workout: Side lift 6kg',
    'push workout: DB chest press 24x2',
  ]),
  quest('mob', 'Do a mobility session', [
    'mobility routine: Ankle circles',
    'flexibility routine: Butterfly',
    'mobility routine: Ankle circles',
  ]),
  quest('sport', 'Practice Sport', [], { recurrence: { freq: 'weekly', interval: 1, anchor: '2026-12-01', weekdays: [2, 4, 6] } }),
];

describe('parseRoutineStep', () => {
  it('splits name and weight', () => {
    expect(parseRoutineStep('pull workout: Cable lift 15')).toEqual({ routine: 'pull', name: 'Cable lift', weight: '15kg' });
    expect(parseRoutineStep('pull workout: Band pull 17x2')?.weight).toBe('17kg x2');
    expect(parseRoutineStep('pull workout: DB curl 9 (isolation)')).toEqual({ routine: 'pull', name: 'DB curl (isolation)', weight: '9kg' });
    expect(parseRoutineStep('pull workout: Side lift 6kg')?.weight).toBe('6kg');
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
    const lift = first.entries.find((e) => e.key === 'pull:cable-lift')!;
    expect(lift.weight).toBe('15kg');
    const done: WorkoutSession = {
      ...first,
      finishedAt: '2026-12-13T17:00:00Z',
      entries: first.entries.map((e) => (e.key === 'pull:cable-lift' ? { ...e, done: true, weight: '17kg' } : e)),
    };
    expect(nextWorkoutDay([done])).toBe('push');
    const second = startSession(QUESTS, undefined, [done], 'pull', '2026-12-17', new Date('2026-12-17T16:00:00Z'), 's2');
    expect(second.entries.find((e) => e.key === 'pull:cable-lift')!.weight).toBe('17kg');
  });
});

describe('trainingNudge', () => {
  it('says lift on a free day and Sport on a Sport day', () => {
    // Mon 14 Dec 2026, nothing done yet.
    const mon = trainingNudge(QUESTS, [], undefined, '2026-12-14');
    expect(mon.liftToday).toBe(true);
    expect(mon.message).toContain('Pull');
    // Tue 15 Dec is a Sport day with free days left.
    const tue = trainingNudge(QUESTS, [], undefined, '2026-12-15');
    expect(tue.liftToday).toBe(false);
    expect(tue.message).toMatch(/Sport today/);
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

describe('lastLogged (CS-270)', () => {
  const entry = (extra: Partial<WorkoutSession['entries'][number]>) => ({ key: 'band-pull', name: 'Band pull', section: 'main' as const, done: false, ...extra });
  const session = (id: string, startedAt: string, e: ReturnType<typeof entry>, finished = true): WorkoutSession => ({
    id, day: 'pull', date: startedAt.slice(0, 10), startedAt, ...(finished ? { finishedAt: startedAt } : {}), entries: [e],
  });

  it('ignores a later untouched suggested weight so earlier reps and notes stay visible', () => {
    const log = [
      session('a', '2026-12-14T19:00:00.000Z', entry({ weight: '13kg', reps: '10,10', note: 'slow negatives', done: true })),
      session('b', '2026-12-21T19:30:00.000Z', entry({ weight: '13kg' })),
    ];
    const before = JSON.stringify(log);
    expect(lastLogged(log, 'band-pull')).toEqual({ weight: '13kg', reps: '10,10', note: 'slow negatives', date: '2026-12-14' });
    expect(JSON.stringify(log)).toBe(before);
  });

  it('counts an explicitly edited weight alone, even without a finish', () => {
    const log = [
      session('a', '2026-12-14T19:00:00.000Z', entry({ weight: '13kg', reps: '10', done: true })),
      session('b', '2026-12-21T19:30:00.000Z', entry({ weight: '15kg', weightEdited: true }), false),
    ];
    expect(lastLogged(log, 'band-pull')).toEqual({ weight: '15kg', reps: undefined, note: undefined, date: '2026-12-21' });
  });

  it('keeps an ambiguous legacy weight when nothing else was recorded', () => {
    const log = [session('a', '2026-12-14T19:00:00.000Z', entry({ weight: '12kg' }))];
    expect(lastLogged(log, 'band-pull')).toMatchObject({ weight: '12kg', date: '2026-12-14' });
  });

  it('keeps the next target separate from the last result', () => {
    const log = [session('a', '2026-12-14T19:00:00.000Z', entry({ weight: '13kg', reps: '8', done: true }))];
    const plan = { routines: { warmup: [], pull: [{ key: 'band-pull', name: 'Band pull', nextWeight: '15kg' }], push: [], cooldown: [] } };
    const planBefore = JSON.stringify(plan);
    const s = startSession(QUESTS, plan, log, 'pull', '2026-12-21', new Date('2026-12-21T19:00:00Z'), 'c');
    expect(s.entries.find((e) => e.key === 'band-pull')?.weight).toBe('15kg');
    expect(lastLogged([...log, s], 'band-pull')).toMatchObject({ weight: '13kg', reps: '8' });
    expect(JSON.stringify(plan)).toBe(planBefore);
  });
});
