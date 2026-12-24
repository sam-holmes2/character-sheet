import { describe, expect, it } from 'vitest';
import { parseShard, wrap } from '../adapters/opSync';
import { applySheetOperations } from './actions';
import { createBlankSheet, isUntouchedBlankSheet } from './blankSheet';
import { EQUIPMENT_IDS, EXERCISES, MOVES, buildFromEquipment, canDo, swapFor, type EquipmentId } from './exerciseLibrary';
import { normalizeV2 } from './importV1';
import { sanitizeWorkoutSession } from './pendingOps';
import { sessionsPerWeek } from './trainingStats';
import {
  dayAsWorkout, dayPatch, exerciseSlug, lastLogged, nextWorkout, patchWorkoutPlan, plannedWorkouts, savedExerciseKey, savedWorkouts,
  startSession, syncSessionToPlan, withWorkout, type SavedWorkout, type WorkoutPlan, type WorkoutSession,
} from './workout';

const COMBOS: EquipmentId[][] = Array.from({ length: 2 ** EQUIPMENT_IDS.length }, (_, bits) => EQUIPMENT_IDS.filter((_, i) => bits & (1 << i)));
const byKey = new Map(EXERCISES.map((e) => [`move:${exerciseSlug(e.name)}`, e]));
const saved = (id: string, extra: Partial<SavedWorkout> = {}): SavedWorkout => ({
  id, ...buildFromEquipment([]), updatedAt: '2026-12-20T10:00:00.000Z', ...extra,
});
const OLD_PLAN: WorkoutPlan = {
  routines: { warmup: [{ key: 'warmup:a', name: 'A' }], pull: [{ key: 'pull:row', name: 'Row', weight: '20kg' }], push: [{ key: 'push:press', name: 'Press' }], cooldown: [] },
};
const OLD_LOG: WorkoutSession[] = [
  { id: 'workout-old1', day: 'pull', date: '2026-12-14', startedAt: '2026-12-14T10:00:00Z', finishedAt: '2026-12-14T11:00:00Z', entries: [{ key: 'pull:row', name: 'Row', section: 'main', done: true, weight: '22kg', reps: '8' }] },
];
const start = (plan: WorkoutPlan, log: WorkoutSession[], id: string, workoutId?: string) =>
  startSession([], plan, log, 'pull', '2026-12-21', new Date('2026-12-21T10:00:00Z'), id, workoutId);

describe('workout from equipment', () => {
  it('gives every mix of equipment one doable exercise per move, each with an amount and a cue', () => {
    expect(byKey.size).toBe(EXERCISES.length);
    const wrong = COMBOS.flatMap((have) => {
      const main = buildFromEquipment(have).main;
      const good = main.length === MOVES.length && main.every((e, i) => {
        const lib = byKey.get(e.key)!;
        return lib.move === MOVES[i] && canDo(lib, have) && !!e.dose && !!e.cue;
      });
      return good ? [] : [`${main.map((e) => e.name).join(', ')} from ${have.join(', ')}`];
    });
    expect(wrong).toEqual([]);
  });

  it('lets every tick change the workout', () => {
    const none = JSON.stringify(buildFromEquipment([]).main);
    for (const id of EQUIPMENT_IDS) expect(JSON.stringify(buildFromEquipment([id]).main), id).not.toBe(none);
  });

  it('swaps within the same move, only to what the equipment allows, and comes back round', () => {
    const have: EquipmentId[] = ['dumbbells'];
    const first = buildFromEquipment(have).main[0]!;
    const seen = [first.key];
    let next = swapFor(first.key, have, [first.key]);
    while (next && next.key !== first.key) {
      expect(byKey.get(next.key)!.move).toBe('legs');
      expect(canDo(byKey.get(next.key)!, have)).toBe(true);
      seen.push(next.key);
      next = swapFor(next.key, have, [next.key]);
    }
    expect(next?.key).toBe(first.key);
    expect(new Set(seen).size).toBe(seen.length);
    expect(swapFor('move:made-up', have, [])).toBeNull();
  });
});

describe('saved workouts beside the original days', () => {
  it('leaves existing routines, logged sessions and counts as they were', () => {
    const before = JSON.stringify([OLD_PLAN, OLD_LOG]);
    const plan = patchWorkoutPlan(OLD_PLAN, { workouts: withWorkout(OLD_PLAN, saved('saved-one')) });
    const begun = start(plan, OLD_LOG, 'workout-new1', 'saved-one');
    const mine = { ...begun, entries: begun.entries.map((e) => ({ ...e, done: true })), finishedAt: '2026-12-21T11:00:00Z' };
    const log = [...OLD_LOG, mine];
    expect(plan.routines).toEqual(OLD_PLAN.routines);
    expect(sessionsPerWeek(log, '2026-12-21', 2)).toMatchObject([{ pull: 1, push: 0, other: 0 }, { pull: 0, push: 0, other: 1 }]);
    expect(start(plan, log, 'workout-new2').entries.map((e) => [e.key, e.weight])).toEqual([['warmup:a', undefined], ['pull:row', '22kg']]);
    expect(JSON.stringify([OLD_PLAN, OLD_LOG])).toBe(before);
  });

  it('carries the last result for an exercise into another saved workout', () => {
    const plan: WorkoutPlan = { workouts: [saved('saved-one'), saved('saved-two', { name: 'Second' })] };
    const one = start(plan, [], 'workout-new1', 'saved-one');
    const log = [{ ...one, finishedAt: 'x', entries: one.entries.map((e) => (e.key === 'move:push-up' ? { ...e, done: true, reps: '9' } : e)) }];
    expect(lastLogged(log, 'move:push-up')?.reps).toBe('9');
    expect(start(plan, log, 'workout-new2', 'saved-two').entries.some((e) => e.key === 'move:push-up')).toBe(true);
    expect(nextWorkout([], plan, log)?.id).toBe('saved-two');
  });

  it('gives the same name the same key, and never reuses one whose exercise was renamed', () => {
    const plan: WorkoutPlan = { workouts: [saved('saved-one', { main: [{ key: 'move:row', name: 'Bent row' }, { key: 'move:squat', name: 'Squat' }] })] };
    expect(savedExerciseKey(plan, 'squat', [])).toBe('move:squat');
    expect(savedExerciseKey(plan, 'Row', [])).toBe('move:row-2');
    expect(savedExerciseKey(plan, 'Squat', ['move:squat'])).toBe('move:squat-2');
  });

  it('keeps workouts made on two devices, the newer edit of one, and a removal', () => {
    const base: WorkoutPlan = { workouts: [saved('saved-one')] };
    const phone = { workouts: withWorkout(base, saved('saved-phone')) };
    const laptop = { workouts: withWorkout(base, saved('saved-one', { name: 'Renamed', updatedAt: '2026-12-22T10:00:00.000Z' })) };
    for (const order of [[phone, laptop], [laptop, phone]]) {
      const merged = order.reduce<WorkoutPlan>((p, patch) => patchWorkoutPlan(p, patch), base);
      expect(savedWorkouts(merged).map((w) => w.name).sort()).toEqual(['Home workout', 'Renamed']);
    }
    const removed = patchWorkoutPlan(base, { workouts: withWorkout(base, saved('saved-one', { updatedAt: '2026-12-22T10:00:00.000Z', removedAt: '2026-12-22T10:00:00.000Z' })) });
    expect(savedWorkouts(patchWorkoutPlan(removed, phone)).map((w) => w.id)).toEqual(['saved-phone']);
  });

  it('leaves a session alone when its workout is not on this device', () => {
    const session = start({ workouts: [saved('saved-one')] }, [], 'workout-new1', 'saved-one');
    expect(syncSessionToPlan(session, [], OLD_PLAN, OLD_LOG)).toBe(session);
  });

  it('survives saving, reloading and syncing', () => {
    const w = saved('saved-one', { equipment: ['dumbbells', 'bench'] });
    const session = start({ workouts: [w] }, [], 'workout-new1', 'saved-one');
    const ops = [{ type: 'setWorkoutPlan', patch: { workouts: [w], equipment: ['dumbbells'] } }, { type: 'saveWorkout', session }] as const;
    const synced = parseShard(ops.map((op, i) => JSON.stringify(wrap({ id: `d1:${i + 1}`, deviceId: 'd1', seq: i + 1, at: '2026-12-21T10:00:00.000Z', day: '2026-12-21', op }))).join('\n'));
    expect(synced.map((r) => r.op)).toEqual(ops);
    const sheet = applySheetOperations(createBlankSheet(), synced.map((r) => r.op), '2026-12-21').sheet;
    expect(isUntouchedBlankSheet({ ...createBlankSheet(), workoutPlan: { workouts: [w] } })).toBe(false);
    const reloaded = normalizeV2(JSON.parse(JSON.stringify(sheet)));
    expect(reloaded.workoutPlan).toEqual({ workouts: [w], equipment: ['dumbbells'] });
    expect(reloaded.workoutLog).toEqual([JSON.parse(JSON.stringify(session))]);
    expect(sanitizeWorkoutSession(session)).toMatchObject({ workoutId: 'saved-one', workoutName: 'Home workout' });
  });
});

describe('one plan, in your own order', () => {
  const ids = (plan: WorkoutPlan | undefined, log: WorkoutSession[] = []) => plannedWorkouts([], plan, log).map((w) => w.id);

  it('starts empty, and an original day opened by accident does not appear', () => {
    expect(ids(undefined)).toEqual([]);
    const opened: WorkoutSession = { ...OLD_LOG[0]!, entries: [] };
    expect(ids(undefined, [opened])).toEqual([]);
    expect(ids(undefined, OLD_LOG)).toEqual(['pull']);
  });

  it('goes round in plan order, and a new workout joins the end', () => {
    let plan = patchWorkoutPlan(OLD_PLAN, { workouts: [saved('saved-one'), saved('saved-two')], order: ['saved-one', 'push'] });
    expect(ids(plan)).toEqual(['saved-one', 'push', 'pull', 'saved-two']);
    plan = patchWorkoutPlan(plan, { order: ['push', 'saved-one', 'pull', 'saved-two'] });
    const did = (n: number, extra: Partial<WorkoutSession>): WorkoutSession => ({ ...OLD_LOG[0]!, id: `workout-n${n}`, startedAt: `2026-12-2${n}T10:00:00Z`, ...extra });
    const log = [did(0, { day: 'push' })];
    expect(nextWorkout([], plan, log)?.id).toBe('saved-one');
    log.push(did(1, { workoutId: 'saved-one' }));
    expect(nextWorkout([], plan, log)?.id).toBe('pull');
    log.push(did(2, { workoutId: 'saved-two' }));
    expect(nextWorkout([], plan, log)?.id).toBe('push');
    expect(nextWorkout([], plan, [...log, did(3, { workoutId: 'saved-gone' })])?.id).toBe('push');
  });

  it('renames and removes an original day without touching its exercises, keys, history or the other day', () => {
    const named = patchWorkoutPlan(OLD_PLAN, dayPatch([], OLD_PLAN, 'pull', { ...dayAsWorkout([], OLD_PLAN, 'pull'), name: 'Back day' }));
    expect(named.routines).toEqual(OLD_PLAN.routines);
    const both = patchWorkoutPlan(named, { dayNames: { push: 'Front day' } });
    expect(plannedWorkouts([], both, OLD_LOG).map((w) => w.name)).toEqual(['Back day', 'Front day']);
    const removed = patchWorkoutPlan(both, { removedDays: ['pull'] });
    expect(ids(removed, OLD_LOG)).toEqual(['push']);
    expect(removed.routines).toEqual(OLD_PLAN.routines);
    expect(lastLogged(OLD_LOG, 'pull:row')?.weight).toBe('22kg');
    const sheet = { ...createBlankSheet(), workoutPlan: { ...removed, order: ['push'] }, workoutLog: OLD_LOG };
    const reloaded = normalizeV2(JSON.parse(JSON.stringify(sheet)));
    expect(reloaded.workoutPlan).toEqual(sheet.workoutPlan);
    expect(reloaded.workoutLog).toEqual(OLD_LOG);
  });
});
