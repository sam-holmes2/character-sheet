import { describe, expect, it } from 'vitest';
import { moveXpSince } from './modeInference';
import type { WorkoutEntry } from './workout';
import { logFields } from './workoutFields';

const entry = (name: string, section: WorkoutEntry['section'] = 'main', more: Partial<WorkoutEntry> = {}): WorkoutEntry => ({ key: name, name, section, done: false, ...more });
const shown = (e: WorkoutEntry, dose?: string, last?: { weight?: string; reps?: string; note?: string }) => {
  const f = logFields(e, { key: e.key, name: e.name, ...(dose ? { dose } : {}) }, last);
  return [f.showWeight && 'Weight', f.showAmount && f.amount, f.startsOpen && 'open'].filter(Boolean);
};

describe('the boxes an exercise needs', () => {
  it('asks nothing of a warm-up or stretch, unless something is already there', () => {
    expect(shown(entry('March on the spot', 'warmup'))).toEqual([]);
    expect(shown(entry('Chest stretch', 'cooldown'))).toEqual([]);
    for (const more of [{ note: 'Tight' }, { reps: '10' }, { weight: '5kg' }]) expect(shown(entry('Arm circles', 'warmup', more))).toEqual(['open']);
  });

  it('asks for weight only where there is one', () => {
    expect(shown(entry('Goblet squat'))).toEqual(['Weight', 'Reps']);
    expect(shown(entry('Push-up'))).toEqual(['Reps']);
    expect(shown(entry('Band row'))).toEqual(['Reps']);
    expect(shown(entry('Pull-up'), undefined, { weight: '5kg' })).toEqual(['Weight', 'Reps']);
    expect(shown(entry('Pull-up', 'main', { weight: '5kg' }))).toEqual(['Weight', 'Reps']);
  });

  it('asks for time or distance in place of reps', () => {
    expect(shown(entry('Plank'))).toEqual(['Seconds']);
    expect(shown(entry('Suitcase hold'))).toEqual(['Weight', 'Seconds']);
    expect(shown(entry('Hill sprint'), '6 x 100m')).toEqual(['Distance']);
    expect(shown(entry('Easy run'))).toEqual(['Minutes']);
    expect(shown(entry('Walking lunge'), '3 sets of 8')).toEqual(['Weight', 'Reps']);
  });

  it('asks about weight for their own exercise until they log it without', () => {
    expect(shown(entry('Garage press'))).toEqual(['Weight', 'Reps']);
    expect(shown(entry('Garage press'), undefined, { reps: '12' })).toEqual(['Reps']);
    expect(shown(entry('Garage press', 'main', { note: 'Slow' }))).toEqual(['Weight', 'Reps', 'open']);
  });
});

it('counts only the time moving since the workout began, up to the daily limit', () => {
  const at = (h: number, m = 0) => new Date(2026, 11, 23, h, m).getTime();
  const move = (h: number, holdMins: number) => ({ mode: 'Move' as const, startedAt: new Date(at(h)).toISOString(), source: 'manual' as const, holdMins });
  expect(moveXpSince([move(10, 120)], at(10), at(10, 30))).toBe(10);
  expect(moveXpSince([move(10, 120)], at(10), at(10, 2))).toBe(0);
  expect(moveXpSince([move(7, 180), move(10, 120)], at(10), at(11))).toBe(0);
  expect(moveXpSince(undefined, at(10), at(11))).toBe(0);
});
