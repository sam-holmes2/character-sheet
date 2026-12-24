import { describe, expect, it } from 'vitest';
import { applySheetOperations } from './actions';
import { createBlankSheet } from './blankSheet';
import { parseSheetField } from './importV1';
import { joinOps, joinWorkouts, joinedWorkouts, keepApartOps, separateOps, splitWorkouts, unfinishedWorkouts } from './splitWorkouts';
import { trainingTotals } from './trainingStats';
import type { SheetOperation, SheetV2 } from './types';
import { lastLogged, nextWorkout, openSession, sessionToResume, trainingNudge, type WorkoutEntry, type WorkoutSession } from './workout';

const NOW = Date.parse('2026-12-22T09:00:00.000Z');
const e = (name: string, more: Partial<WorkoutEntry> = {}): WorkoutEntry => ({ key: `move:${name.toLowerCase()}`, name, section: 'main', done: false, ...more });
const log = (id: string, startedAt: string, entries: WorkoutEntry[], more: Partial<WorkoutSession> = {}): WorkoutSession =>
  ({ id: `workout-${id}`, day: 'pull', date: startedAt.slice(0, 10), startedAt: `${startedAt}:00.000Z`, entries, ...more });

const first = log('first', '2026-12-21T18:35', [e('Row', { done: true, weight: '20kg', reps: '10, 9' }), e('Curl', { weight: '8kg' }), e('Hang', { done: true, note: 'Left side tight' })]);
const second = log('second', '2026-12-21T23:50', [e('Row', { weight: '20kg' }), e('Curl', { done: true, weight: '10kg', weightEdited: true, reps: '12' })], { finishedAt: '2026-12-22T00:20:00.000Z', note: 'Good one' });
const other = log('other', '2026-12-21T20:00', [e('Squat', { done: true })], { workoutId: 'saved-legs', workoutName: 'Legs', finishedAt: '2026-12-21T20:30:00.000Z' });
const sheetWith = (...workoutLog: WorkoutSession[]): SheetV2 => ({
  ...createBlankSheet(), workoutLog,
  workoutPlan: { routines: { warmup: [], pull: [{ key: 'move:row', name: 'Row' }], push: [{ key: 'move:press', name: 'Press' }], cooldown: [] } },
});
const apply = (sheet: SheetV2, ops: SheetOperation[] | null) => applySheetOperations(sheet, ops!, '2026-12-22').sheet;

describe('a workout logged as two', () => {
  it('offers only the same workout, close together', () => {
    expect(splitWorkouts([second, other, first], NOW)).toEqual([[first, second]]);
    const nextDay = log('later', '2026-12-22T18:35', [e('Row', { done: true })]);
    expect(splitWorkouts([first, nextDay], Date.parse('2026-12-22T21:00:00Z'))).toEqual([]);
    expect(splitWorkouts([first, { ...second, entries: [e('Row', { weight: '20kg' })], note: ' ' }], NOW)).toEqual([]);
    expect(splitWorkouts([first, second], NOW + 30 * 86_400_000)).toEqual([]);
  });

  it('counts as one everywhere, with every result kept, and gives the pieces back exactly', () => {
    const pairs: [WorkoutSession, WorkoutSession][] = [[first, second], [{ ...first, finishedAt: '2026-12-21T18:55:00.000Z' }, second], [first, { ...second, entries: [], note: 'Rest is in my notebook' }]];
    for (const [a, b] of pairs) {
      const before = sheetWith(a, other, b);
      const joined = joinWorkouts([b, a]);
      const after = apply(before, joinOps(before.workoutLog, [a, b], joined.session));
      expect(after.workoutLog).toHaveLength(2);
      expect(after.workoutLog!.find((s) => s.id === other.id)).toEqual(other);
      expect(trainingTotals(after.workoutLog, '2026-12-22').thisMonth).toBe(2);
      expect(trainingNudge([], after.workoutLog, after.workoutPlan, '2026-12-22').liftsDone).toBe(1);
      expect(nextWorkout([], after.workoutPlan, after.workoutLog)?.id).toBe('push');
      expect(lastLogged(after.workoutLog, 'move:row')).toMatchObject({ weight: '20kg', reps: '10, 9', date: '2026-12-21' });
      expect(lastLogged(after.workoutLog, 'move:hang')?.note).toBe('Left side tight');
      expect(joined.session.note).toBe(b.note);
      // Saved, synced or imported, it is the same log.
      expect(parseSheetField('workoutLog', JSON.parse(JSON.stringify(after.workoutLog)))).toEqual(after.workoutLog);
      expect(splitWorkouts(after.workoutLog, NOW)).toEqual([]);
      expect(joinedWorkouts(after.workoutLog, NOW)).toEqual([joined.session]);
      const apart = apply(after, separateOps(joined.session));
      expect(apart.workoutLog!.map(({ keptApart: _, ...s }) => s)).toEqual(expect.arrayContaining([a, b, other]));
      expect(apart.workoutLog).toHaveLength(3);
      expect(splitWorkouts(apart.workoutLog, NOW)).toEqual([]);
    }
  });

  it('keeps both results of one exercise and says to check it', () => {
    const again = { ...second, entries: [e('Row', { done: true, weight: '24kg', weightEdited: true, reps: '6', note: 'Heavier' }), e('Hang', { done: true })] };
    const { session, check } = joinWorkouts([first, again]);
    expect(check).toEqual(['move:row']);
    expect(session.entries[0]).toMatchObject({ done: true, weight: '24kg, 20kg', reps: '10, 9, 6', note: 'Heavier' });
    // Written twice the same, it is kept once and still flagged.
    expect(joinWorkouts([first, { ...second, entries: first.entries }])).toMatchObject({ check: ['move:row', 'move:hang'], session: { entries: [{ reps: '10, 9' }, {}, { note: 'Left side tight' }] } });
  });

  it('changes nothing when a piece has changed or gone since the preview', () => {
    const { session } = joinWorkouts([first, second]);
    expect(joinOps([{ ...first, note: 'new' }, second], [first, second], session)).toBeNull();
    expect(joinOps([second], [first, second], session)).toBeNull();
    // Confirming twice: the first join has already replaced a piece.
    const once = apply(sheetWith(first, second), joinOps([first, second], [first, second], session));
    expect(joinOps(once.workoutLog, [first, second], session)).toBeNull();
  });

  it('stays open while the workout is still going, and joins a third piece without nesting', () => {
    const { session } = joinWorkouts([first, second], true);
    expect(session.finishedAt).toBeUndefined();
    const third = log('third', '2026-12-22T01:00', [e('Curl', { done: true, reps: '8' })]);
    expect(joinWorkouts([session, third]).session.parts).toEqual([first, second, third]);
  });

  it('keeps what was added after joining when they are separated', () => {
    const { session } = joinWorkouts([first, second], true);
    const later = { ...session, finishedAt: '2026-12-22T01:00:00.000Z', entries: [...session.entries, e('Press', { done: true, reps: '5' })] };
    const [a, b] = separateOps(later).map((op) => (op as { session: WorkoutSession }).session);
    expect(a).toEqual({ ...first, keptApart: true });
    expect(b!.entries).toEqual([...second.entries, later.entries.at(-1)]);
  });

  it('leaves a note, or a cooldown alone, out of the rotation and the counts', () => {
    const finishedAt = '2026-12-21T18:55:00.000Z';
    for (const s of [{ ...first, finishedAt, entries: [e('Row')], note: 'Hi' }, { ...first, finishedAt, entries: [e('Row'), e('Bend', { section: 'cooldown', done: true })] }]) {
      const sheet = sheetWith(s);
      expect(trainingTotals(sheet.workoutLog, '2026-12-22').thisMonth).toBe(0);
      expect(trainingNudge([], sheet.workoutLog, sheet.workoutPlan, '2026-12-22').liftsDone).toBe(0);
      expect(nextWorkout([], sheet.workoutPlan, sheet.workoutLog)?.id).toBe('pull');
    }
    expect(nextWorkout([], sheetWith({ ...first, finishedAt }).workoutPlan, [{ ...first, finishedAt }])?.id).toBe('push');
  });

  it('stops offering once told they are separate', () => {
    expect(splitWorkouts(apply(sheetWith(first, second), keepApartOps([first, second])).workoutLog, NOW)).toEqual([]);
  });
});

describe('a workout left unfinished', () => {
  it('carries on past midnight, but not into the next evening', () => {
    expect(openSession([first], '2026-12-22', Date.parse('2026-12-22T00:10:00Z'))).toBe(first);
    expect(openSession([first], '2026-12-22', Date.parse('2026-12-22T19:00:00Z'))).toBeNull();
    const today = log('today', '2026-12-22T00:05', [e('Row')]);
    expect(openSession([today, first], '2026-12-22', Date.parse('2026-12-22T00:10:00Z'))).toBe(today);
  });

  it('is gone straight back into for a while, then asked about, even on the same day', () => {
    const at = (time: string) => Date.parse(`2026-12-21T${time}:00Z`);
    const morning = log('morning', '2026-12-21T08:00', [e('Row', { done: true })]);
    expect(sessionToResume([morning], '2026-12-21', at('09:00'))).toBe(morning);
    expect(sessionToResume([morning], '2026-12-21', at('15:40'))).toBeNull();
    expect(unfinishedWorkouts([morning], undefined, at('15:40'))).toEqual([morning]);
    // Only a note so far.
    const noted = { ...log('noted', '2026-12-21T08:00', []), note: 'Slept badly' };
    expect(sessionToResume([noted], '2026-12-21', at('09:00'))).toBe(noted);
    expect(sessionToResume([noted], '2026-12-21', at('15:40'))).toBeNull();
    expect(unfinishedWorkouts([noted], undefined, at('15:40'))).toEqual([noted]);
  });

  it('is listed until it is finished, unless it is the one going on now', () => {
    const empty = log('empty', '2026-12-21T10:00', [e('Row', { weight: '20kg' })]);
    expect(unfinishedWorkouts([first, second, empty], undefined, NOW)).toEqual([first]);
    expect(unfinishedWorkouts([first], first.id, NOW)).toEqual([]);
  });
});
