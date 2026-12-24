import { describe, expect, it } from 'vitest';
import { readOffers } from './chatChanges';
import { createBlankSheet } from './blankSheet';
import { laterItems, openDates, questsElsewhere, splitDoNowUpcoming, withTimeMoved } from './questSchedule';
import type { Quest } from './types';

const DAY = '2026-12-23'; // a Wednesday
const q = (id: string, more: Partial<Quest> = {}): Quest => ({ id, title: id, kind: 'side', priority: 3, completedDates: [], xpReward: 10, ...more }) as Quest;
/** Where the phone's Quests screen puts each one. */
function places(quests: Quest[]) {
  const { doNow, upcoming } = splitDoNowUpcoming(quests, `${DAY}T12:00`);
  const [now, later] = [doNow, laterItems(upcoming)].map((l) => l.map((i) => i.quest.id));
  const done = quests.filter((x) => x.completedDates.includes(DAY)).map((x) => x.id);
  const { anyTime, others } = questsElsewhere(quests, new Set([...now!, ...later!, ...done]), DAY);
  return { now, later, done, anyTime: anyTime.map((x) => x.id), others: others.map((i) => [i.quest.id, i.dateIso]) };
}

describe('every open Quest has a place on the phone', () => {
  it('finds one chat added with no date', () => {
    const [op] = readOffers([{ kind: 'quest', title: 'Sort the shed' }], createBlankSheet(), DAY);
    const added = (op as { quest: Partial<Quest> }).quest;
    expect(places([q(added.id!, { ...added, priority: 2 })]).anyTime).toEqual([added.id]);
  });

  it('puts each in exactly one place, and leaves out what is finished', () => {
    const quests = [
      q('top', { priority: 1 }), q('some day'), q('newer'), q('sooner', { priority: 2 }), q('today', { dueDate: DAY }), q('next week', { dueDate: '2026-12-30' }),
      q('spring', { dueDate: '2027-03-01' }), q('fridays and mondays', { kind: 'regular', daysOfWeek: [1, 5] }), q('no days', { kind: 'regular' }),
      q('habit done before', { kind: 'regular', completedDates: ['2026-12-01'] }),
      q('weekly', { kind: 'regular', recurrence: { freq: 'weekly', interval: 8 } as Quest['recurrence'], nextDue: '2027-02-03' }),
      q('finished', { completedDates: ['2026-12-20'] }), q('done now', { completedDates: [DAY] }),
      q('step', { parentId: 'some day' }), q('lost step', { parentId: 'gone' }), q('main-quest', { kind: 'main' }),
    ];
    expect(places(quests)).toEqual({
      now: ['today', 'top'], later: ['next week'], done: ['done now'],
      anyTime: ['sooner', 'lost step', 'newer', 'some day'],
      others: [['fridays and mondays', '2026-12-25'], ['weekly', '2027-02-03'], ['spring', '2027-03-01'], ['habit done before', undefined], ['no days', undefined]],
    });
  });
});

describe('moving a habit set by weekday', () => {
  const mondays = q('mondays', { kind: 'regular', daysOfWeek: [1] });
  it('moves its next day to tomorrow when asked on a day it is not on, never adding a day', () => {
    const moved = withTimeMoved(mondays, DAY, '2026-12-24', DAY);
    expect(moved.dateOverrides).toEqual({ '2026-12-28': '2026-12-24' });
    expect(openDates(moved, DAY, 14)).toEqual(['2026-12-24', '2027-01-04']);
  });
  it('moves nothing when it has no day to move', () => {
    const skipped = { ...mondays, dateOverrides: { '2026-12-28': 'skip', '2027-01-04': 'skip' } } as Quest;
    expect(withTimeMoved(skipped, DAY, '2026-12-24', DAY)).toBe(skipped);
  });
});
