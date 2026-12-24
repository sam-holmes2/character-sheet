import { expect, it } from 'vitest';
import { LocalDeterministicTriageAdapter } from './ai';
import { createBlankSheet } from '../domain/blankSheet';
import type { Quest } from '../domain/types';

/** Which day a move leaves from, and where it goes. */
const quest = (over: Partial<Quest>) => ({ id: 'q', title: 'Ring mum', kind: 'side', priority: 2, completedDates: [], xpReward: 10, progress: 0, ...over }) as Quest;
const fridays = { kind: 'regular', nextDue: '2026-12-25', recurrence: { freq: 'weekly', interval: 1, weekdays: [5], anchor: '2026-12-25' } } as Partial<Quest>;
const moved = async (said: string, over: Partial<Quest> = {}) => {
  const [op] = (await new LocalDeterministicTriageAdapter(() => '2026-12-23').proposeSheetOperations(said, { ...createBlankSheet(), quests: [quest(over)] })).operations;
  return op?.type === 'shiftQuestOccurrence' ? [op.fromDateIso, op.toDateIso] : op;
};

it.each<[string, Partial<Quest>, string[]]>([
  ['move ring mum to monday', fridays, ['2026-12-25', '2026-12-28']],
  ['move ring mum from friday to monday', fridays, ['2026-12-25', '2026-12-28']],
  ['skip ring mum', fridays, ['2026-12-25', 'skip']],
  ['put off ring mum until 2 jan', { dueDate: '2026-12-24' }, ['2026-12-24', '2027-01-02']],
  ['postpone the talk to mum to tomorrow', { title: 'Talk to mum', dueDate: '2026-12-23' }, ['2026-12-23', '2026-12-24']],
  ['missed ring mum today, going tomorrow', { dueDate: '2026-12-23' }, ['2026-12-23', '2026-12-24']],
])('"%s"', async (said, over, want) => {
  expect(await moved(said, over)).toEqual(want);
});

it('no day to go to moves nothing', async () => {
  expect(await moved('move ring mum to the top')).toBeUndefined();
});
