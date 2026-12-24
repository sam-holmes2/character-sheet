import { describe, expect, it } from 'vitest';
import type { Quest } from '../domain/types';
import { workoutQuestDisplay, type WorkoutSession } from '../domain/workout';
import { workoutGuidance } from './workoutGuidance';

const lift: Quest = {
  id: 'gym', kind: 'regular', title: 'Example strength session', priority: 2,
  progress: 0, xpReward: 0, completedDates: [], steps: [],
};
const QUESTS = [lift];

describe('workoutGuidance', () => {
  const log: WorkoutSession[] = [
    { id: 'a', day: 'pull', date: '2026-12-14', startedAt: '2026-12-14T10:00:00Z', finishedAt: 'x', entries: [{ key: 'main:demo', name: 'Example lift', section: 'main', done: true }] },
    { id: 'b', day: 'push', date: '2026-12-16', startedAt: '2026-12-16T10:00:00Z', finishedAt: 'x', entries: [{ key: 'main:demo', name: 'Example lift', section: 'main', done: true }] },
  ];

  it('Steve weekly goal met with no session open shows no lift prompt', () => {
    const fri = workoutGuidance(QUESTS, log, undefined, '2026-12-18');
    expect(fri.title).toBe('Lifting done for the week');
    expect(fri.title).not.toMatch(/pull|push|workout/i);
    expect(fri.why).toMatch(/Lifting done for the week/);
    expect(fri.why).toMatch(/Lifts 2\/2/);
  });

  it('still names the lift while the goal is open or a session is under way', () => {
    const plan = { routines: { warmup: [], pull: [{ key: 'pull:demo', name: 'Example lift' }], push: [], cooldown: [] } };
    expect(workoutGuidance(QUESTS, [], plan, '2026-12-14').title).toBe(workoutQuestDisplay(QUESTS, [], plan, '2026-12-14').title);
    expect(workoutGuidance(QUESTS, [], plan, '2026-12-14').title).toContain('pull');
    const open: WorkoutSession = { id: 'c', day: 'pull', date: '2026-12-18', startedAt: '2026-12-18T10:00:00Z', entries: [{ key: 'pull:demo', section: 'main', name: 'Example lift', done: false }] };
    expect(workoutGuidance(QUESTS, [...log, open], undefined, '2026-12-18').canStart(lift)).toBe(true);
    expect(workoutGuidance(QUESTS, [...log, open], undefined, '2026-12-18').title).toBe(workoutQuestDisplay(QUESTS, [...log, open], undefined, '2026-12-18').title);
    expect(workoutGuidance(QUESTS, [...log, open], undefined, '2026-12-18').title).toContain('pull');
  });

  it('names no pull or push day for someone who has set none up', () => {
    const none = workoutGuidance(QUESTS, [], undefined, '2026-12-14');
    expect(none.title).toBe('Do a workout');
    expect(none.titleFor(lift)).toBe(lift.title);
    const workouts = [{ id: 'saved-1', name: 'Home workout', warmup: [], main: [], cooldown: [], updatedAt: '2026-12-01T00:00:00Z' }];
    const own = workoutGuidance(QUESTS, [], { workouts }, '2026-12-14');
    expect(own.title).toBe('Do the Home workout');
    expect(own.titleFor(lift)).toBe('Do the Home workout');
    expect(own.why).toMatch(/^Home workout today\./);
  });

  it('keeps the finished lift as the title on the day it was done', () => {
    expect(workoutGuidance(QUESTS, log, undefined, '2026-12-16').title).toBe(workoutQuestDisplay(QUESTS, log, undefined, '2026-12-16').title);
    expect(workoutGuidance(QUESTS, log, undefined, '2026-12-16').title).toContain('push');
  });

  it('keeps mobility available at target and restores lifting next week', () => {
    const mobility = { ...lift, id: 'stretch', title: 'Mobility routine' };
    for (const date of ['2026-12-16', '2026-12-18']) {
      const view = workoutGuidance(QUESTS, log, undefined, date);
      expect(view.canStart(lift)).toBe(false);
      expect(view.canStart(mobility)).toBe(true);
    }
    expect(workoutGuidance(QUESTS, log, undefined, '2026-12-21').canStart(lift)).toBe(true);
  });
});
