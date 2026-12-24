import { describe, expect, it } from 'vitest';
import { applySheetOperations } from './actions';
import { createBlankSheet } from './blankSheet';
import { parseSheetField } from './importV1';
import { sanitizeWorkoutPlanPatch, sanitizeWorkoutSession } from './pendingOps';
import { splitWorkouts } from './splitWorkouts';
import { exerciseHistories, movementSnippet, sessionsPerWeek, trainingTotals } from './trainingStats';
import { logFields } from './workoutFields';
import type { Quest } from './types';
import {
  buildWorkoutPlan, finishedQuests, sectionOf, nextWorkout, patchWorkoutPlan, sessionName, STANDALONE, startSession, switchedDay, trainingNudge,
  type WorkoutPlan, type WorkoutSection, type WorkoutSession,
} from './workout';

const ex = (key: string, name: string) => ({ key, name });
const PLAN: WorkoutPlan = {
  routines: { warmup: [ex('warmup:circles', 'Ankle circles')], pull: [{ ...ex('pull:row', 'Row'), nextWeight: '24kg', nextNote: 'Slow' }], push: [ex('push:press', 'Press')], cooldown: [ex('cooldown:fold', 'Forward fold')] },
  workouts: [{ id: 'saved-garden', name: 'Garden', warmup: [ex('warmup:circles', 'Ankle circles'), ex('move:twist', 'Twist')], main: [ex('move:squat', 'Squat')], cooldown: [], updatedAt: '2026-12-01T00:00:00Z' }],
  finishers: [ex('finisher:carry', 'Suitcase carry')],
};
const names = (plan: WorkoutPlan | undefined, day: 'pull' | 'push', id?: string) => buildWorkoutPlan([], day, plan, id).map((e) => e.name);
const start = (id?: string, plan: WorkoutPlan | undefined = PLAN) => startSession([], plan, [], 'pull', '2026-12-21', new Date('2026-12-21T10:00:00Z'), 'workout-test1', id);
const finish = (s: WorkoutSession, section?: WorkoutSection): WorkoutSession =>
  ({ ...s, finishedAt: '2026-12-21T11:00:00Z', entries: s.entries.map((e) => ({ ...e, done: !section || sectionOf(e) === section })) });

describe('finishers', () => {
  it('are one menu in every workout, between the main part and the cooldown', () => {
    expect(names(PLAN, 'pull')).toEqual(['Ankle circles', 'Row', 'Suitcase carry', 'Forward fold']);
    expect(names(PLAN, 'push')).toEqual(['Ankle circles', 'Press', 'Suitcase carry', 'Forward fold']);
    expect(names(PLAN, 'pull', 'saved-garden')).toEqual(['Ankle circles', 'Twist', 'Squat', 'Suitcase carry']);
    const edited = patchWorkoutPlan(PLAN, { finishers: [ex('finisher:carry', 'Long carry')] });
    for (const day of ['pull', 'push'] as const) expect(names(edited, day)).toContain('Long carry');
    expect(edited.routines).toBe(PLAN.routines);
  });

  it('leave an earlier log and an older plan as they were', () => {
    const logged = finish(start());
    const sheet = { ...createBlankSheet(), workoutPlan: PLAN, workoutLog: [logged] };
    const after = applySheetOperations(sheet, [{ type: 'setWorkoutPlan', patch: { finishers: [] } }], '2026-12-22').sheet;
    expect(after.workoutLog).toEqual([logged]);
    const { finishers: _, ...older } = PLAN;
    expect(start(undefined, older).entries).toMatchObject([{ key: 'warmup:circles' }, { key: 'pull:row', weight: '24kg' }, { key: 'cooldown:fold' }]);
  });

  it('stay ticked when the workout is switched to the other day, with only the lift replaced', () => {
    const open = { ...start(), note: 'Good', entries: start().entries.map((e) => ({ ...e, done: true })) };
    const extra = { key: 'warmup:gone', name: 'Left the plan', section: 'warmup' as const, done: true };
    const moved = switchedDay({ ...open, entries: [...open.entries, extra] }, startSession([], PLAN, [], 'push', '2026-12-21', new Date('2026-12-21T10:20:00Z'), open.id));
    expect(moved).toMatchObject({ id: open.id, day: 'push', note: 'Good', startedAt: open.startedAt });
    expect(moved.entries.map((e) => [e.name, sectionOf(e), e.done])).toEqual([
      ['Ankle circles', 'warmup', true], ['Press', 'main', false], ['Suitcase carry', 'finisher', true], ['Forward fold', 'cooldown', true], ['Left the plan', 'warmup', true],
    ]);
  });

  it('are not shown as a main lift in Stats or while logging', () => {
    const s = finish(start());
    s.entries = s.entries.map((e) => ({ ...e, weight: '20kg', reps: '10' }));
    expect(exerciseHistories([s]).find((h) => h.name === 'Suitcase carry')?.section).toBe('finisher');
    expect(movementSnippet([s], '2026-12-21').lifts.map((l) => l.name)).toEqual(['Row']);
    const carry = start().entries.find((e) => e.finisher)!;
    expect(logFields(carry, undefined, null).showAmount).toBe(false);
  });

  it('survive being saved, queued and loaded', () => {
    expect(parseSheetField('workoutPlan', JSON.parse(JSON.stringify(PLAN)))).toEqual(PLAN);
    expect(sanitizeWorkoutPlanPatch({ finishers: PLAN.finishers })).toEqual({ finishers: PLAN.finishers });
    const logged = finish(start());
    expect(sanitizeWorkoutSession(logged)?.entries.map(sectionOf)).toEqual(['warmup', 'main', 'finisher', 'cooldown']);
    // v2.0.4 refuses a section it does not know, and everything after it waits.
    expect(new Set(logged.entries.map((e) => e.section))).toEqual(new Set(['warmup', 'main', 'cooldown']));
    expect(parseSheetField('workoutLog', [logged])).toEqual([logged]);
  });
});

describe('Mobility, Flexibility and Misc', () => {
  it('read the lists already in someone’s workouts, once each, and never the finishers', () => {
    expect(names(PLAN, 'pull', STANDALONE.mobility)).toEqual(['Ankle circles', 'Twist']);
    expect(names(PLAN, 'pull', STANDALONE.flexibility)).toEqual(['Forward fold']);
    expect(names(PLAN, 'pull', STANDALONE.misc)).toEqual([]);
  });

  it('offer a few general ones on a blank sheet', () => {
    expect(names(undefined, 'pull', STANDALONE.mobility).length).toBeGreaterThan(1);
    expect(names(undefined, 'pull', STANDALONE.flexibility).length).toBeGreaterThan(1);
  });

  it('are kept in the log without moving the plan on or adding a workout', () => {
    const misc = { ...finish(start(STANDALONE.misc)), note: 'Long hike' };
    for (const s of [finish(start(STANDALONE.mobility)), finish(start(STANDALONE.flexibility)), misc, finish(start(), 'cooldown'), finish(start(), 'finisher')]) {
      expect(nextWorkout([], PLAN, [s])?.id).toBe('pull');
      expect(trainingNudge([], [s], PLAN, '2026-12-21').liftsDone).toBe(0);
      expect(trainingTotals([s], '2026-12-21').sessions).toBe(0);
      expect(sessionsPerWeek([s], '2026-12-21', 1)).toMatchObject([{ pull: 0, push: 0, other: 0 }]);
      expect(sanitizeWorkoutSession(s)).toEqual(s);
    }
    expect(sessionName(PLAN, misc)).toBe('Misc');
    expect(splitWorkouts([misc, { ...misc, id: 'workout-test2', startedAt: '2026-12-21T12:00:00Z' }], Date.parse('2026-12-21T13:00:00Z'))).toEqual([]);
    expect(nextWorkout([], PLAN, [finish(start())])?.id).toBe('push');
  });

  it('tick only the Quest for the work done', () => {
    const quest = (id: string, title: string): Quest => ({ id, kind: 'regular', title, priority: 2, progress: 0, xpReward: 5, completedDates: [], steps: [] });
    const quests = [quest('lift', 'Strength session'), quest('mob', 'Mobility routine'), quest('flex', 'Flexibility')];
    const ticked = (s: WorkoutSession) => finishedQuests({ quests, xpLog: [] }, s).map((op) => (op as { questId: string }).questId);
    expect(ticked(finish(start(), 'cooldown'))).toEqual(['flex']);
    expect(ticked(finish(start(), 'finisher'))).toEqual([]);
    expect(ticked(finish(start(STANDALONE.mobility)))).toEqual(['mob']);
    expect(ticked(finish(start()))).toEqual(['lift', 'mob', 'flex']);
  });
});
