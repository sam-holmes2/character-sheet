import { describe, expect, it } from 'vitest';
import { exerciseHistories, loadOf, movementSnippet, newBests, repsOf, sessionsPerWeek, trainingTotals } from './trainingStats';
import type { WorkoutEntry, WorkoutSession } from './workout';

const entry = (key: string, patch: Partial<WorkoutEntry> = {}): WorkoutEntry => ({
  key,
  name: key.split(':')[1]!,
  section: 'main',
  done: true,
  ...patch,
});

const session = (id: string, date: string, day: 'pull' | 'push', entries: WorkoutEntry[], finished = true): WorkoutSession => ({
  id,
  day,
  date,
  startedAt: `${date}T18:00:00.000Z`,
  ...(finished ? { finishedAt: `${date}T19:00:00.000Z` } : {}),
  entries,
});

describe('parsing free text', () => {
  it('reads load and reps from free text', () => {
    expect(loadOf('24kg')).toBe(24);
    expect(loadOf('17kg x2')).toBe(17);
    expect(loadOf('')).toBeNull();
    expect(repsOf('8, 8, 6')).toEqual({ best: 8, total: 22 });
    expect(repsOf('12')).toEqual({ best: 12, total: 12 });
    expect(repsOf('felt good')).toBeNull();
  });
});

describe('history and bests', () => {
  const log = [
    session('a', '2026-12-01', 'pull', [entry('pull:pull-up', { reps: '6, 5' }), entry('pull:db-row', { weight: '20kg' })]),
    session('b', '2026-12-04', 'pull', [entry('pull:pull-up', { reps: '7, 6' }), entry('pull:db-row', { weight: '22kg' })]),
    session('c', '2026-12-08', 'pull', [entry('pull:pull-up', { reps: '9' }), entry('pull:db-row', { weight: '22kg' }), entry('pull:new-move', { reps: '10' })]),
  ];

  it('builds one point per session and tracks the best', () => {
    const pu = exerciseHistories(log).find((h) => h.key === 'pull:pull-up')!;
    expect(pu.points.map((p) => p.bestReps)).toEqual([6, 7, 9]);
    expect(pu.bestReps).toEqual({ value: 9, date: '2026-12-08' });
  });

  it('celebrates only beaten bests, never a first-ever number', () => {
    const bests = newBests(log[2]!, log);
    expect(bests).toEqual([{ key: 'pull:pull-up', name: 'pull-up', kind: 'reps', value: 9, previous: 7 }]);
    expect(newBests(log[1]!, log).map((b) => `${b.kind}:${b.value}`)).toEqual(['reps:7', 'load:22']);
  });

  it('counts finished sessions per week and month', () => {
    const weeks = sessionsPerWeek(log, '2026-12-09', 3);
    // Tue 1 and Fri 4 Dec share the week of Mon 30 Nov; Tue 8 Dec is the next week.
    expect(weeks.map((w) => w.pull)).toEqual([0, 2, 1]);
    const t = trainingTotals(log, '2026-12-09');
    expect(t).toMatchObject({ sessions: 3, thisMonth: 3, lastMonth: 0 });
    expect(t.personalBests).toBe(3);
  });

  it('ignores an unfinished session in weekly counts', () => {
    const open = [...log, session('d', '2026-12-09', 'push', [entry('push:dip', { reps: '5' })], false)];
    expect(sessionsPerWeek(open, '2026-12-09', 1)[0]).toMatchObject({ push: 0 });
  });
});

describe('CS-90 movement snippet', () => {
  const log = [
    session('old', '2026-10-01', 'pull', [entry('pull:db-row', { weight: '30kg' })]),
    session('a', '2026-11-25', 'pull', [entry('pull:db-row', { weight: '20kg' }), entry('pull:pull-up', { reps: '6, 5' })]),
    session('b', '2026-12-08', 'push', [entry('push:dip', { reps: '10' }), entry('warmup:hang', { section: 'warmup', reps: '1' })]),
    session('c', '2026-12-15', 'pull', [entry('pull:db-row', { weight: '22.5kg' }), entry('pull:pull-up', { reps: '5, 4' })]),
  ];

  it('counts this week and lists recent main lifts newest first', () => {
    const s = movementSnippet(log, '2026-12-17');
    expect(s.thisWeek).toMatchObject({ weekStart: '2026-12-14', pull: 1, push: 0 });
    expect(s.weeks).toHaveLength(4);
    expect(s.lifts.map((l) => l.key)).toEqual(['pull:db-row', 'pull:pull-up', 'push:dip']);
  });

  it('shows only gains inside the window, never a drop', () => {
    const [row, pullUp, dip] = movementSnippet(log, '2026-12-17').lifts;
    expect(row).toMatchObject({ metric: 'load', last: 22.5, gain: 2.5 });
    expect(pullUp).toMatchObject({ metric: 'reps', last: 5, gain: null });
    expect(dip).toMatchObject({ metric: 'reps', last: 10, gain: null });
  });

  it('is empty for an empty log', () => {
    const s = movementSnippet(undefined, '2026-12-17');
    expect(s.lifts).toEqual([]);
    expect(s.thisWeek).toMatchObject({ pull: 0, push: 0 });
  });
});
